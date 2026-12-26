param location string = resourceGroup().location
@secure()
param adminPassword string
param webSubnetId string
param appSubnetId string
param aksSubnetId string
param appNsgId string
param vmPipId string
param backendPoolId string

var vmSettings = {
  hardwareProfile: { vmSize: 'Standard_B2s' }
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
}

resource publicNic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'public-nic'
  location: location
  properties: {
    ipConfigurations: [
      {
        name: 'ipconfig'
        properties: {
          subnet: { id: webSubnetId }
          privateIPAllocationMethod: 'Dynamic'
          publicIPAddress: { id: vmPipId }
        }
      }
    ]
  }
}

resource publicVm 'Microsoft.Compute/virtualMachines@2024-07-01' = {
  name: 'public-vm'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: union(vmSettings, {
    osProfile: {
      computerName: 'public-vm'
      adminUsername: 'azureuser'
      adminPassword: adminPassword
      linuxConfiguration: { disablePasswordAuthentication: false }
    }
    networkProfile: { networkInterfaces: [{ id: publicNic.id }] }
  })
}

resource privateNic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'private-nic'
  location: location
  properties: {
    networkSecurityGroup: { id: appNsgId }
    ipConfigurations: [
      {
        name: 'ipconfig'
        properties: {
          subnet: { id: appSubnetId }
          privateIPAllocationMethod: 'Dynamic'
          loadBalancerBackendAddressPools: [{ id: backendPoolId }]
        }
      }
    ]
  }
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
    userAssignedIdentities: { '${worker.id}': {} }
  }
  properties: union(vmSettings, {
    osProfile: {
      computerName: 'private-vm'
      adminUsername: 'azureuser'
      adminPassword: adminPassword
      linuxConfiguration: { disablePasswordAuthentication: false }
    }
    networkProfile: { networkInterfaces: [{ id: privateNic.id }] }
  })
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
        vnetSubnetID: aksSubnetId
      }
    ]
    networkProfile: { networkPlugin: 'azure' }
  }
}

output publicVmPrincipalId string = publicVm.identity.principalId
output workerPrincipalId string = worker.properties.principalId
