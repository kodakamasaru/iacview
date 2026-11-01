param location string = resourceGroup().location
param integrationSubnetId string
param storageName string

resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'demo-plan'
  location: location
  kind: 'linux'
  sku: { name: 'P1v3' }
  properties: { reserved: true }
}

resource publicWeb 'Microsoft.Web/sites@2023-12-01' = {
  name: 'demo-web'
  location: location
  kind: 'app,linux'
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    virtualNetworkSubnetId: integrationSubnetId
  }

  resource settings 'config' = {
    name: 'appsettings'
    properties: { STORAGE_ACCOUNT: storageName }
  }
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

output principalId string = publicWeb.identity.principalId
