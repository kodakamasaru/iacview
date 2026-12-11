// PaaS の公開の読み方と、ARM の既定値を確かめる構成。main.json と同じく bicep build の出力（paas.json）を読む。
param location string = 'japaneast'
param prefix string

@secure()
param adminPassword string

var tenant = subscription().tenantId

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'paas-vnet'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.1.0.0/16'] }
    subnets: [
      { name: 'data', properties: { addressPrefix: '10.1.1.0/24', natGateway: { id: nat.id } } }
      { name: 'cache', properties: { addressPrefix: '10.1.2.0/24' } }
      { name: 'scale', properties: { addressPrefix: '10.1.3.0/24' } }
      { name: 'env', properties: { addressPrefix: '10.1.4.0/23' } }
    ]
  }
}

resource natIp 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: 'nat-pip'
  location: location
  sku: { name: 'Standard' }
  properties: { publicIPAllocationMethod: 'Static' }
}

resource nat 'Microsoft.Network/natGateways@2024-05-01' = {
  name: 'paas-nat'
  location: location
  sku: { name: 'Standard' }
  properties: { publicIpAddresses: [{ id: natIp.id }] }
}

// 書かなければ開いている
resource openVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'open-kv'
  location: location
  properties: {
    tenantId: tenant
    sku: { family: 'A', name: 'standard' }
    enablePurgeProtection: true
  }
}

resource closedVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'closed-kv'
  location: location
  properties: {
    tenantId: tenant
    sku: { family: 'A', name: 'standard' }
    networkAcls: { defaultAction: 'Deny', bypass: 'AzureServices' }
  }
}

resource unknownVault 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'unknown-kv'
  location: location
  properties: {
    tenantId: tenant
    sku: { family: 'A', name: 'standard' }
    publicNetworkAccess: prefix
  }
}

resource filteredCosmos 'Microsoft.DocumentDB/databaseAccounts@2024-05-15' = {
  name: 'filtered-cosmos'
  location: location
  properties: {
    databaseAccountOfferType: 'Standard'
    locations: [{ locationName: location }]
    ipRules: [{ ipAddressOrRange: '203.0.113.1' }]
  }
}

resource openCosmos 'Microsoft.DocumentDB/databaseAccounts@2024-05-15' = {
  name: 'open-cosmos'
  location: location
  properties: {
    databaseAccountOfferType: 'Standard'
    locations: [{ locationName: location }]
  }
}

resource vnetRedis 'Microsoft.Cache/redis@2024-03-01' = {
  name: 'vnet-redis'
  location: location
  properties: {
    sku: { name: 'Premium', family: 'P', capacity: 1 }
    subnetId: resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'cache')
  }
}

resource ruledRedis 'Microsoft.Cache/redis@2024-03-01' = {
  name: 'ruled-redis'
  location: location
  properties: {
    sku: { name: 'Basic', family: 'C', capacity: 0 }
  }

  resource rule 'firewallRules' = {
    name: 'office'
    properties: { startIP: '203.0.113.0', endIP: '203.0.113.255' }
  }
}

resource anonymousRegistry 'Microsoft.ContainerRegistry/registries@2023-11-01-preview' = {
  name: 'anonymousacr'
  location: location
  sku: { name: 'Standard' }
  properties: { anonymousPullEnabled: true }
}

resource noAddressGroup 'Microsoft.ContainerInstance/containerGroups@2023-05-01' = {
  name: 'no-address-aci'
  location: location
  properties: {
    osType: 'Linux'
    containers: [
      {
        name: 'app'
        properties: { image: 'nginx', resources: { requests: { cpu: 1, memoryInGB: 1 } } }
      }
    ]
  }
}

resource publicGroup 'Microsoft.ContainerInstance/containerGroups@2023-05-01' = {
  name: 'public-aci'
  location: location
  properties: {
    osType: 'Linux'
    ipAddress: { type: 'Public', ports: [{ port: 80, protocol: 'TCP' }] }
    containers: [
      {
        name: 'app'
        properties: { image: 'nginx', ports: [{ port: 80 }], resources: { requests: { cpu: 1, memoryInGB: 1 } } }
      }
    ]
  }
}

resource privateCluster 'Microsoft.ContainerService/managedClusters@2024-09-01' = {
  name: 'private-aks'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    dnsPrefix: 'private'
    apiServerAccessProfile: { enablePrivateCluster: true }
    agentPoolProfiles: [
      { name: 'system', count: 1, vmSize: 'Standard_D2s_v3', mode: 'System' }
      { name: 'user', count: 1, vmSize: 'Standard_D2s_v3', mode: 'User' }
    ]
  }
}

resource limitedCluster 'Microsoft.ContainerService/managedClusters@2024-09-01' = {
  name: 'limited-aks'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    dnsPrefix: 'limited'
    apiServerAccessProfile: { authorizedIPRanges: ['203.0.113.0/24'] }
    agentPoolProfiles: [{ name: 'system', count: 1, vmSize: 'Standard_D2s_v3', mode: 'System' }]
  }
}

resource environment 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'paas-env'
  location: location
  properties: {
    vnetConfiguration: {
      internal: true
      infrastructureSubnetId: resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'env')
    }
  }
}

resource internalApp 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'internal-app'
  location: location
  properties: {
    environmentId: environment.id
    configuration: { ingress: { external: true, targetPort: 80 } }
  }
}

resource postgres 'Microsoft.DBforPostgreSQL/flexibleServers@2023-12-01-preview' = {
  name: 'vnet-postgres'
  location: location
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  properties: {
    version: '16'
    administratorLogin: 'pgadmin'
    administratorLoginPassword: adminPassword
    network: { delegatedSubnetResourceId: resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'data') }
  }
}

resource wideMysql 'Microsoft.DBforMySQL/flexibleServers@2023-12-30' = {
  name: 'wide-mysql'
  location: location
  sku: { name: 'Standard_B1ms', tier: 'Burstable' }
  properties: {
    version: '8.0.21'
    administratorLogin: 'myadmin'
    administratorLoginPassword: adminPassword
  }

  resource all 'firewallRules' = {
    name: 'all'
    properties: { startIpAddress: '0.0.0.0', endIpAddress: '255.255.255.255' }
  }
}

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'paas-plan'
  location: location
  sku: { name: 'P1v3' }
}

resource restrictedWeb 'Microsoft.Web/sites@2023-12-01' = {
  name: 'restricted-web'
  location: location
  kind: 'app'
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      ipSecurityRestrictionsDefaultAction: 'Deny'
      ipSecurityRestrictions: [
        { ipAddress: '203.0.113.0/24', action: 'Allow', priority: 100, name: 'office' }
      ]
    }
  }
}

resource functionApp 'Microsoft.Web/sites@2023-12-01' = {
  name: 'paas-func'
  location: location
  kind: 'functionapp,linux'
  properties: { serverFarmId: plan.id }
}

// 名前が式。同じ式の resourceId で指せる
resource hashedStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'st${uniqueString(resourceGroup().id)}'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
}

resource vault2 'Microsoft.Storage/storageAccounts/fileServices/shares@2023-05-01' = {
  name: '${hashedStorage.name}/default/data'
}

resource diagnostics 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = {
  name: 'vault-logs'
  scope: openVault
  properties: { storageAccountId: hashedStorage.id }
}

// 既定のロールでなく、テンプレートのロール
resource customRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = {
  name: guid(resourceGroup().id, 'custom')
  properties: {
    roleName: 'custom-admin'
    type: 'CustomRole'
    assignableScopes: [resourceGroup().id]
    permissions: [{ actions: ['*'] }]
  }
}

resource worker 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'paas-worker'
  location: location
}

resource customAssignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, worker.id, 'custom')
  scope: openVault
  properties: {
    roleDefinitionId: customRole.id
    principalId: worker.properties.principalId
  }
}

// テンプレートの外の実体
resource sharedSubnet 'Microsoft.Network/virtualNetworks/subnets@2024-05-01' existing = {
  name: 'shared-vnet/shared'
}

resource sharedNic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'shared-nic'
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'ipconfig'
        properties: { subnet: { id: sharedSubnet.id }, privateIPAllocationMethod: 'Dynamic' }
      }
    ]
  }
}

resource scaleSet 'Microsoft.Compute/virtualMachineScaleSets@2024-07-01' = {
  name: 'paas-vmss'
  location: location
  sku: { name: 'Standard_B2s', capacity: 2 }
  properties: {
    overprovision: false
    virtualMachineProfile: {
      osProfile: {
        computerNamePrefix: 'vmss'
        adminUsername: 'azureuser'
        adminPassword: adminPassword
        linuxConfiguration: { disablePasswordAuthentication: false }
      }
      networkProfile: {
        networkInterfaceConfigurations: [
          {
            name: 'nic'
            properties: {
              ipConfigurations: [
                {
                  name: 'ipconfig'
                  properties: {
                    subnet: { id: resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'scale') }
                    publicIPAddressConfiguration: { name: 'pip' }
                  }
                }
              ]
            }
          }
        ]
      }
    }
  }
}

resource extension 'Microsoft.Compute/virtualMachineScaleSets/extensions@2024-07-01' = {
  parent: scaleSet
  name: 'custom-script'
  properties: { publisher: 'Microsoft.Azure.Extensions', type: 'CustomScript', typeHandlerVersion: '2.1' }
}
