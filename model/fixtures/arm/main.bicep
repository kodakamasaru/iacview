// model/fixtures/azure/main.tf と同じ構成の Bicep。名前を同じにして、Terraform の plan と同じ結果になることを固定する。
// 書き方は Bicep の素直な形にそろえる。サブネットと NSG の規則はインライン、関連付けも本体の属性に書く。
// main.json は bicep build の出力（手で編集しない）。
param location string = 'japaneast'

@secure()
param adminPassword string

var contributor = 'b24988ac-6180-42a0-ab88-20f7382dd24c'
var reader = 'acdd72a7-3385-48ef-bd42-f606fba81ae7'
var blobReader = '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1'

// ---------- ネットワーク ----------

resource webNsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: 'web-nsg'
  location: location
  properties: {
    securityRules: [
      {
        name: 'ssh'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourcePortRange: '*'
          destinationPortRange: '22'
          sourceAddressPrefix: 'Internet'
          destinationAddressPrefix: '*'
        }
      }
    ]
  }
}

resource appNsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: 'app-nsg'
  location: location
}

resource denySsh 'Microsoft.Network/networkSecurityGroups/securityRules@2024-05-01' = {
  parent: appNsg
  name: 'deny-ssh'
  properties: {
    priority: 100
    direction: 'Inbound'
    access: 'Deny'
    protocol: 'Tcp'
    sourcePortRange: '*'
    destinationPortRange: '22'
    sourceAddressPrefix: '*'
    destinationAddressPrefix: '*'
  }
}

resource allowSsh 'Microsoft.Network/networkSecurityGroups/securityRules@2024-05-01' = {
  parent: appNsg
  name: 'ssh'
  properties: {
    priority: 200
    direction: 'Inbound'
    access: 'Allow'
    protocol: 'Tcp'
    sourcePortRange: '*'
    destinationPortRange: '22'
    sourceAddressPrefix: '0.0.0.0/0'
    destinationAddressPrefix: '*'
  }
}

resource allowHttps 'Microsoft.Network/networkSecurityGroups/securityRules@2024-05-01' = {
  parent: appNsg
  name: 'https'
  properties: {
    priority: 300
    direction: 'Inbound'
    access: 'Allow'
    protocol: 'Tcp'
    sourcePortRange: '*'
    destinationPortRange: '443'
    sourceAddressPrefix: '*'
    destinationAddressPrefix: '*'
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'demo-vnet'
  location: location
  properties: {
    addressSpace: {
      addressPrefixes: ['10.0.0.0/16']
    }
    subnets: [
      {
        name: 'web'
        properties: {
          addressPrefix: '10.0.1.0/24'
          networkSecurityGroup: { id: webNsg.id }
        }
      }
      {
        name: 'app'
        properties: { addressPrefix: '10.0.2.0/24' }
      }
      {
        name: 'integration'
        properties: {
          addressPrefix: '10.0.3.0/24'
          delegations: [
            {
              name: 'web'
              properties: { serviceName: 'Microsoft.Web/serverFarms' }
            }
          ]
        }
      }
      {
        name: 'AzureBastionSubnet'
        properties: { addressPrefix: '10.0.4.0/26' }
      }
      {
        name: 'aks'
        properties: { addressPrefix: '10.0.8.0/22' }
      }
    ]
  }

  resource web 'subnets' existing = {
    name: 'web'
  }
  resource app 'subnets' existing = {
    name: 'app'
  }
  resource integration 'subnets' existing = {
    name: 'integration'
  }
  resource bastion 'subnets' existing = {
    name: 'AzureBastionSubnet'
  }
  resource aks 'subnets' existing = {
    name: 'aks'
  }
}

// ---------- VM ----------

resource vmPip 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: 'vm-pip'
  location: location
  sku: { name: 'Standard' }
  properties: { publicIPAllocationMethod: 'Static' }
}

resource publicNic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'public-nic'
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'ipconfig'
        properties: {
          subnet: { id: vnet::web.id }
          privateIPAllocationMethod: 'Dynamic'
          publicIPAddress: { id: vmPip.id }
        }
      }
    ]
  }
  dependsOn: [vnet]
}

resource publicVm 'Microsoft.Compute/virtualMachines@2024-07-01' = {
  name: 'public-vm'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    hardwareProfile: { vmSize: 'Standard_B2s' }
    osProfile: {
      computerName: 'public-vm'
      adminUsername: 'azureuser'
      adminPassword: adminPassword
      linuxConfiguration: { disablePasswordAuthentication: false }
    }
    storageProfile: {
      imageReference: {
        publisher: 'Canonical'
        offer: 'ubuntu-24_04-lts'
        sku: 'server'
        version: 'latest'
      }
      osDisk: {
        createOption: 'FromImage'
        caching: 'ReadWrite'
        managedDisk: { storageAccountType: 'Standard_LRS' }
      }
    }
    networkProfile: {
      networkInterfaces: [{ id: publicNic.id }]
    }
  }
}

resource lbPip 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: 'lb-pip'
  location: location
  sku: { name: 'Standard' }
  properties: { publicIPAllocationMethod: 'Static' }
}

resource lb 'Microsoft.Network/loadBalancers@2024-05-01' = {
  name: 'public-lb'
  location: location
  sku: { name: 'Standard' }
  properties: {
    frontendIPConfigurations: [
      {
        name: 'frontend'
        properties: {
          publicIPAddress: { id: lbPip.id }
        }
      }
    ]
    backendAddressPools: [{ name: 'backend' }]
  }

  resource backend 'backendAddressPools' existing = {
    name: 'backend'
  }
}

// 内部の VM: 外部アドレスなし。NIC に NSG を付け、ロードバランサーのプールに入れる
resource privateNic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'private-nic'
  location: location
  properties: {
    networkSecurityGroup: { id: appNsg.id }
    ipConfigurations: [
      {
        name: 'ipconfig'
        properties: {
          subnet: { id: vnet::app.id }
          privateIPAllocationMethod: 'Dynamic'
          loadBalancerBackendAddressPools: [{ id: lb::backend.id }]
        }
      }
    ]
  }
  dependsOn: [vnet, lb]
}

resource worker 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'worker-id'
  location: location
}

resource privateVm 'Microsoft.Compute/virtualMachines@2024-07-01' = {
  name: 'private-vm'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${worker.id}': {}
    }
  }
  properties: {
    hardwareProfile: { vmSize: 'Standard_B2s' }
    osProfile: {
      computerName: 'private-vm'
      adminUsername: 'azureuser'
      adminPassword: adminPassword
      linuxConfiguration: { disablePasswordAuthentication: false }
    }
    storageProfile: {
      imageReference: {
        publisher: 'Canonical'
        offer: 'ubuntu-24_04-lts'
        sku: 'server'
        version: 'latest'
      }
      osDisk: {
        createOption: 'FromImage'
        caching: 'ReadWrite'
        managedDisk: { storageAccountType: 'Standard_LRS' }
      }
    }
    networkProfile: {
      networkInterfaces: [{ id: privateNic.id }]
    }
  }
}

// ---------- 入口 ----------

resource bastionPip 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: 'bastion-pip'
  location: location
  sku: { name: 'Standard' }
  properties: { publicIPAllocationMethod: 'Static' }
}

resource bastionHost 'Microsoft.Network/bastionHosts@2024-05-01' = {
  name: 'demo-bastion'
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'ipconfig'
        properties: {
          subnet: { id: vnet::bastion.id }
          publicIPAddress: { id: bastionPip.id }
        }
      }
    ]
  }
  dependsOn: [vnet]
}

// ---------- Web App ----------

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'demo-plan'
  location: location
  kind: 'linux'
  sku: { name: 'P1v3' }
  properties: { reserved: true }
}

resource publicStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'demopublicsa'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: { allowBlobPublicAccess: true }

  resource blob 'blobServices' = {
    name: 'default'

    resource assets 'containers' = {
      name: 'assets'
      properties: { publicAccess: 'Blob' }
    }
  }
}

resource publicWeb 'Microsoft.Web/sites@2023-12-01' = {
  name: 'demo-web'
  location: location
  kind: 'app,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    virtualNetworkSubnetId: vnet::integration.id
    siteConfig: {
      appSettings: [
        {
          name: 'STORAGE_ACCOUNT'
          value: publicStorage.name
        }
      ]
    }
  }
  dependsOn: [vnet]
}

resource closedWeb 'Microsoft.Web/sites@2023-12-01' = {
  name: 'demo-admin'
  location: location
  kind: 'app,linux'
  properties: {
    serverFarmId: plan.id
    publicNetworkAccess: 'Disabled'
  }
}

// ---------- データ ----------

resource closedStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'democlosedsa'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    publicNetworkAccess: 'Disabled'
    allowBlobPublicAccess: false
  }
}

resource storageEndpoint 'Microsoft.Network/privateEndpoints@2024-05-01' = {
  name: 'storage-pe'
  location: location
  properties: {
    subnet: { id: vnet::app.id }
    privateLinkServiceConnections: [
      {
        name: 'storage'
        properties: {
          privateLinkServiceId: closedStorage.id
          groupIds: ['blob']
        }
      }
    ]
  }
  dependsOn: [vnet]
}

resource ruledStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'demoruledsa'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    networkAcls: { defaultAction: 'Deny' }
  }
}

resource openSql 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: 'demo-sql-open'
  location: location
  properties: {
    version: '12.0'
    administratorLogin: 'sqladmin'
    administratorLoginPassword: adminPassword
  }

  resource all 'firewallRules' = {
    name: 'all'
    properties: {
      startIpAddress: '0.0.0.0'
      endIpAddress: '255.255.255.255'
    }
  }
}

resource internalSql 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: 'demo-sql-internal'
  location: location
  properties: {
    version: '12.0'
    administratorLogin: 'sqladmin'
    administratorLoginPassword: adminPassword
  }

  resource azure 'firewallRules' = {
    name: 'azure'
    properties: {
      startIpAddress: '0.0.0.0'
      endIpAddress: '0.0.0.0'
    }
  }

  resource app 'databases' = {
    name: 'app'
    location: location
  }
}

resource aks 'Microsoft.ContainerService/managedClusters@2024-09-01' = {
  name: 'demo-aks'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    dnsPrefix: 'demo'
    agentPoolProfiles: [
      {
        name: 'default'
        count: 1
        vmSize: 'Standard_D2s_v3'
        mode: 'System'
        vnetSubnetID: vnet::aks.id
      }
    ]
    networkProfile: { networkPlugin: 'azure' }
  }
  dependsOn: [vnet]
}

// ---------- 権限 ----------

module publicContributor 'subscription-role.bicep' = {
  name: 'public-contributor'
  scope: subscription()
  params: { principalId: publicVm.identity.principalId }
}

resource workerReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(closedStorage.id, worker.id, blobReader)
  scope: closedStorage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobReader)
    principalId: worker.properties.principalId
  }
}

resource webStorage 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(publicStorage.id, publicWeb.id, contributor)
  scope: publicStorage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', contributor)
    principalId: publicWeb.identity.principalId
  }
}

resource externalReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, reader)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', reader)
    principalId: '11111111-1111-1111-1111-111111111111'
  }
}
