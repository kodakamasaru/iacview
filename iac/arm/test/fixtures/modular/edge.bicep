param location string = resourceGroup().location
param bastionSubnetId string

var addresses = ['vm', 'lb', 'bastion']

resource pips 'Microsoft.Network/publicIPAddresses@2024-05-01' = [
  for name in addresses: {
    name: '${name}-pip'
    location: location
    sku: { name: 'Standard' }
    properties: { publicIPAllocationMethod: 'Static' }
  }
]

resource lb 'Microsoft.Network/loadBalancers@2024-05-01' = {
  name: 'public-lb'
  location: location
  sku: { name: 'Standard' }
  properties: {
    frontendIPConfigurations: [
      {
        name: 'frontend'
        properties: { publicIPAddress: { id: pips[1].id } }
      }
    ]
  }

  resource backend 'backendAddressPools' = {
    name: 'backend'
  }
}

resource bastionHost 'Microsoft.Network/bastionHosts@2024-05-01' = {
  name: 'demo-bastion'
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'ipconfig'
        properties: {
          subnet: { id: bastionSubnetId }
          publicIPAddress: { id: pips[2].id }
        }
      }
    ]
  }
}

output vmPipId string = pips[0].id
output backendPoolId string = lb::backend.id
