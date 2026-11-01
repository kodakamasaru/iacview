// サブネットはループで書く
param location string = resourceGroup().location

var subnets = [
  { name: 'web', prefix: '10.0.1.0/24', delegated: false, nsg: true }
  { name: 'app', prefix: '10.0.2.0/24', delegated: false, nsg: false }
  { name: 'integration', prefix: '10.0.3.0/24', delegated: true, nsg: false }
  { name: 'AzureBastionSubnet', prefix: '10.0.4.0/26', delegated: false, nsg: false }
  { name: 'aks', prefix: '10.0.8.0/22', delegated: false, nsg: false }
]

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
  properties: {
    securityRules: [
      {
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
      {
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
      {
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
    ]
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'demo-vnet'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.0.0.0/16'] }
    subnets: [
      for subnet in subnets: {
        name: subnet.name
        properties: {
          addressPrefix: subnet.prefix
          networkSecurityGroup: subnet.nsg ? { id: webNsg.id } : null
          delegations: subnet.delegated ? [{ name: 'web', properties: { serviceName: 'Microsoft.Web/serverFarms' } }] : []
        }
      }
    ]
  }
}

// インラインのサブネットの ID は、VNet の出力の添字でも読める
output subnetIds object = {
  web: vnet.properties.subnets[0].id
  app: vnet.properties.subnets[1].id
  integration: vnet.properties.subnets[2].id
  AzureBastionSubnet: resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'AzureBastionSubnet')
  aks: resourceId('Microsoft.Network/virtualNetworks/subnets', vnet.name, 'aks')
}
output appNsgId string = appNsg.id
