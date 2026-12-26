param location string = resourceGroup().location
@secure()
param adminPassword string
param appSubnetId string

var servers = [
  { name: 'demo-sql-open', rule: 'all', last: '255.255.255.255' }
  { name: 'demo-sql-internal', rule: 'azure', last: '0.0.0.0' }
]

resource publicStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'demopublicsa'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: { allowBlobPublicAccess: true }
}

resource blob 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: publicStorage
  name: 'default'
}

resource assets 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blob
  name: 'assets'
  properties: { publicAccess: 'Blob' }
}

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
    subnet: { id: appSubnetId }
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
}

resource ruledStorage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'demoruledsa'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: { networkAcls: { defaultAction: 'Deny' } }
}

resource sqlServers 'Microsoft.Sql/servers@2023-08-01-preview' = [
  for server in servers: {
    name: server.name
    location: location
    properties: {
      version: '12.0'
      administratorLogin: 'sqladmin'
      administratorLoginPassword: adminPassword
    }
  }
]

resource rules 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = [
  for (server, i) in servers: {
    parent: sqlServers[i]
    name: server.rule
    properties: {
      startIpAddress: '0.0.0.0'
      endIpAddress: server.last
    }
  }
]

resource database 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: sqlServers[1]
  name: 'app'
  location: location
}

output publicStorageName string = publicStorage.name
output closedStorageName string = closedStorage.name
