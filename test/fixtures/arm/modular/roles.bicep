param workerPrincipalId string
param webPrincipalId string
param closedStorageName string
param publicStorageName string

var contributor = 'b24988ac-6180-42a0-ab88-20f7382dd24c'
var reader = 'acdd72a7-3385-48ef-bd42-f606fba81ae7'
var blobReader = '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1'

resource closedStorage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: closedStorageName
}

resource publicStorage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = {
  name: publicStorageName
}

resource workerReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(closedStorage.id, workerPrincipalId, blobReader)
  scope: closedStorage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobReader)
    principalId: workerPrincipalId
  }
}

resource webStorage 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(publicStorage.id, webPrincipalId, contributor)
  scope: publicStorage
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', contributor)
    principalId: webPrincipalId
  }
}

resource externalReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, reader)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', reader)
    principalId: '11111111-1111-1111-1111-111111111111'
  }
}
