// サブスクリプションの範囲の役割の割り当て。Bicep では別のスコープを module でしか書けない
targetScope = 'subscription'

param principalId string
param roleName string = 'Contributor'

var contributor = 'b24988ac-6180-42a0-ab88-20f7382dd24c'

resource assignment 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(subscription().id, principalId, roleName)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', contributor)
    principalId: principalId
  }
}
