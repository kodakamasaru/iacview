// ../main.bicep と同じ構成を、サブスクリプションのスコープから module に分けて書いたもの。main.json は bicep build の出力。
// 利用者定義の型があるので languageVersion 2.0（resources がシンボリック名のオブジェクト）になる。
targetScope = 'subscription'

type placement = {
  group: string
  location: string
}

param naming placement = {
  group: 'demo-rg'
  location: 'japaneast'
}

@secure()
param adminPassword string

var contributor = 'b24988ac-6180-42a0-ab88-20f7382dd24c'

resource group 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: naming.group
  location: naming.location
}

module network 'network.bicep' = {
  name: 'network'
  scope: group
}

module edge 'edge.bicep' = {
  name: 'edge'
  scope: group
  params: { bastionSubnetId: network.outputs.subnetIds.AzureBastionSubnet }
}

module compute 'compute.bicep' = {
  name: 'compute'
  scope: group
  params: {
    adminPassword: adminPassword
    webSubnetId: network.outputs.subnetIds.web
    appSubnetId: network.outputs.subnetIds.app
    aksSubnetId: network.outputs.subnetIds.aks
    appNsgId: network.outputs.appNsgId
    vmPipId: edge.outputs.vmPipId
    backendPoolId: edge.outputs.backendPoolId
  }
}

module data 'data.bicep' = {
  name: 'data'
  scope: group
  params: {
    adminPassword: adminPassword
    appSubnetId: network.outputs.subnetIds.app
  }
}

module web 'web.bicep' = {
  name: 'web'
  scope: group
  params: {
    integrationSubnetId: network.outputs.subnetIds.integration
    storageName: data.outputs.publicStorageName
  }
}

module roles 'roles.bicep' = {
  name: 'roles'
  scope: group
  params: {
    workerPrincipalId: compute.outputs.workerPrincipalId
    webPrincipalId: web.outputs.principalId
    closedStorageName: data.outputs.closedStorageName
    publicStorageName: data.outputs.publicStorageName
  }
}

resource publicContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(subscription().id, 'public-vm', contributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', contributor)
    principalId: compute.outputs.publicVmPrincipalId
  }
}
