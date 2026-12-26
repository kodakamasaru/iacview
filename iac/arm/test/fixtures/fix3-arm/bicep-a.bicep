param enablePublic bool
param useId bool
param deployNsg bool
@secure()
param dbPassword string
param location string = 'japaneast'
param netRg string = 'net-rg'

resource hubNsg 'Microsoft.Network/networkSecurityGroups@2023-05-01' existing = {
  name: 'hub-nsg'
  scope: resourceGroup(netRg)
}
resource hubSubnet 'Microsoft.Network/virtualNetworks/subnets@2023-05-01' existing = {
  name: 'hub/web'
  scope: resourceGroup(netRg)
}
resource pip 'Microsoft.Network/publicIPAddresses@2023-05-01' = if (enablePublic) {
  name: 'pip'
  location: location
  sku: { name: 'Standard' }
  properties: { publicIPAllocationMethod: 'Static' }
}
resource nic 'Microsoft.Network/networkInterfaces@2023-05-01' = {
  name: 'nic'
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'c'
        properties: {
          subnet: { id: hubSubnet.id }
          publicIPAddress: enablePublic ? { id: pip.id } : null
          privateIPAllocationMethod: 'Dynamic'
        }
      }
    ]
    networkSecurityGroup: deployNsg ? { id: hubNsg.id } : null
  }
}
resource vm 'Microsoft.Compute/virtualMachines@2023-07-01' = {
  name: 'vm'
  location: location
  identity: useId ? { type: 'SystemAssigned' } : null
  properties: {
    hardwareProfile: { vmSize: 'Standard_B1s' }
    osProfile: { computerName: 'vm', adminUsername: 'a', adminPassword: dbPassword, linuxConfiguration: { disablePasswordAuthentication: false } }
    storageProfile: { osDisk: { createOption: 'FromImage' } }
    networkProfile: { networkInterfaces: [ { id: nic.id } ] }
  }
}
resource st 'Microsoft.Storage/storageAccounts@2023-01-01' = {
  name: 'stx'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
}
resource ra 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(st.id, 'x')
  scope: st
  properties: {
    principalId: vm.identity.principalId
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'b24988ac-6180-42a0-ab88-20f7382dd24c')
  }
}
