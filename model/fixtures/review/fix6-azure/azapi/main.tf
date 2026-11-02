# azapi_resource の実 plan。ダミーの認証情報で plan だけを取る（apply しない）。
# トークンは model/fixtures/azure/fake-msi.mjs が返す。取り方は同じファイルの先頭のとおりで、Azure には接続しない。
terraform {
  required_providers {
    azapi = {
      source  = "Azure/azapi"
      version = "2.13.0"
    }
  }
}

provider "azapi" {
  subscription_id = "00000000-0000-0000-0000-000000000000"
  tenant_id       = "00000000-0000-0000-0000-000000000000"
  use_msi         = true
  use_cli         = false
}

locals {
  subscription = "/subscriptions/00000000-0000-0000-0000-000000000000"
  location     = "japaneast"
}

resource "azapi_resource" "group" {
  type      = "Microsoft.Resources/resourceGroups@2024-03-01"
  name      = "azapi-rg"
  parent_id = local.subscription
  location  = local.location
}

# 公開のストレージと、匿名で読めるコンテナ
resource "azapi_resource" "open_storage" {
  type      = "Microsoft.Storage/storageAccounts@2023-01-01"
  name      = "azapiopen"
  parent_id = azapi_resource.group.id
  location  = local.location
  body = {
    kind = "StorageV2"
    sku  = { name = "Standard_LRS" }
    properties = {
      allowBlobPublicAccess = true
    }
  }
}

resource "azapi_resource" "open_container" {
  type      = "Microsoft.Storage/storageAccounts/blobServices/containers@2023-01-01"
  name      = "open"
  parent_id = "${azapi_resource.open_storage.id}/blobServices/default"
  body = {
    properties = { publicAccess = "Blob" }
  }
}

# 閉じたストレージ
resource "azapi_resource" "closed_storage" {
  type      = "Microsoft.Storage/storageAccounts@2023-01-01"
  name      = "azapiclosed"
  parent_id = azapi_resource.group.id
  location  = local.location
  body = {
    kind = "StorageV2"
    sku  = { name = "Standard_LRS" }
    properties = {
      publicNetworkAccess = "Disabled"
    }
  }
}

resource "azapi_resource" "vnet" {
  type      = "Microsoft.Network/virtualNetworks@2023-11-01"
  name      = "azapi-vnet"
  parent_id = azapi_resource.group.id
  location  = local.location
  body = {
    properties = {
      addressSpace = { addressPrefixes = ["10.0.0.0/16"] }
    }
  }
}

resource "azapi_resource" "nsg" {
  type      = "Microsoft.Network/networkSecurityGroups@2023-11-01"
  name      = "azapi-nsg"
  parent_id = azapi_resource.group.id
  location  = local.location
  body = {
    properties = {
      securityRules = [{
        name = "ssh"
        properties = {
          access                   = "Allow"
          direction                = "Inbound"
          priority                 = 100
          protocol                 = "Tcp"
          sourceAddressPrefix      = "*"
          sourcePortRange          = "*"
          destinationAddressPrefix = "*"
          destinationPortRange     = "22"
        }
      }]
    }
  }
}

resource "azapi_resource" "rule" {
  type      = "Microsoft.Network/networkSecurityGroups/securityRules@2023-11-01"
  name      = "https"
  parent_id = azapi_resource.nsg.id
  body = {
    properties = {
      access                   = "Allow"
      direction                = "Inbound"
      priority                 = 110
      protocol                 = "Tcp"
      sourceAddressPrefix      = "*"
      sourcePortRange          = "*"
      destinationAddressPrefix = "*"
      destinationPortRange     = "443"
    }
  }
}

resource "azapi_resource" "subnet" {
  type      = "Microsoft.Network/virtualNetworks/subnets@2023-11-01"
  name      = "front"
  parent_id = azapi_resource.vnet.id
  body = {
    properties = {
      addressPrefix        = "10.0.1.0/24"
      networkSecurityGroup = { id = azapi_resource.nsg.id }
    }
  }
}

resource "azapi_resource" "ip" {
  type      = "Microsoft.Network/publicIPAddresses@2023-11-01"
  name      = "azapi-ip"
  parent_id = azapi_resource.group.id
  location  = local.location
  body = {
    sku = { name = "Standard" }
    properties = {
      publicIPAllocationMethod = "Static"
    }
  }
}

resource "azapi_resource" "nic" {
  type      = "Microsoft.Network/networkInterfaces@2023-11-01"
  name      = "azapi-nic"
  parent_id = azapi_resource.group.id
  location  = local.location
  body = {
    properties = {
      ipConfigurations = [{
        name = "ip"
        properties = {
          privateIPAllocationMethod = "Dynamic"
          subnet                    = { id = azapi_resource.subnet.id }
          publicIPAddress           = { id = azapi_resource.ip.id }
        }
      }]
    }
  }
}

resource "azapi_resource" "vm" {
  type      = "Microsoft.Compute/virtualMachines@2024-03-01"
  name      = "azapi-vm"
  parent_id = azapi_resource.group.id
  location  = local.location
  identity {
    type = "SystemAssigned"
  }
  body = {
    properties = {
      hardwareProfile = { vmSize = "Standard_B2s" }
      networkProfile = {
        networkInterfaces = [{ id = azapi_resource.nic.id }]
      }
      osProfile = {
        adminUsername = "azureuser"
        computerName  = "azapivm"
        linuxConfiguration = {
          disablePasswordAuthentication = true
          ssh = {
            publicKeys = [{
              path    = "/home/azureuser/.ssh/authorized_keys"
              keyData = "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDF030ujGxDgrduvDIZpg1PbW/v6WlkeAgssFGZxgs1kTwWRtkU82XgqdYbapyg4PZcu/Rbq/k4gMrevBPA6cyIH0m6N1jzFwRoxaj2d5cX4uYbUcm3GMj7iJ3mE8Uz/Cpq6a8Ze4oUl5wOMAYuYqC4ekoIlz7onupKFHajwwvkM2uP390GoeMCUwLXny7TQyLdEuFgmEkb0VFMudndg88KOyTAVPvGrgI+qbqPne5D1xDxRxFfZll05Txo9i9i5+kvcgTfyqStzR8ZGRDyiU6bmTNZJxTUPiVHvSa286pLhf8FcR12o5E3zIjOyeeyxlIxkAjju083/zQDqrPd4Ay7 demo"
            }]
          }
        }
      }
      storageProfile = {
        imageReference = {
          publisher = "Canonical"
          offer     = "ubuntu-24_04-lts"
          sku       = "server"
          version   = "latest"
        }
        osDisk = {
          createOption = "FromImage"
          managedDisk  = { storageAccountType = "Standard_LRS" }
        }
      }
    }
  }
  response_export_values = ["identity.principalId"]
}

# VM の ID に、ストレージの権限を与える
resource "azapi_resource" "assignment" {
  type      = "Microsoft.Authorization/roleAssignments@2022-04-01"
  name      = "11111111-1111-1111-1111-111111111111"
  parent_id = azapi_resource.closed_storage.id
  body = {
    properties = {
      principalId      = azapi_resource.vm.output.identity.principalId
      roleDefinitionId = "${local.subscription}/providers/Microsoft.Authorization/roleDefinitions/b24988ac-6180-42a0-ab88-20f7382dd24c"
    }
  }
}

# ファイアウォールの規則で全開放したデータベース
resource "azapi_resource" "sql" {
  type      = "Microsoft.Sql/servers@2023-08-01-preview"
  name      = "azapi-sql"
  parent_id = azapi_resource.group.id
  location  = local.location
  body = {
    properties = {
      administratorLogin         = "sqladmin"
      administratorLoginPassword = "Not-a-real-password-1"
    }
  }
}

resource "azapi_resource" "sql_rule" {
  type      = "Microsoft.Sql/servers/firewallRules@2023-08-01-preview"
  name      = "all"
  parent_id = azapi_resource.sql.id
  body = {
    properties = {
      startIpAddress = "0.0.0.0"
      endIpAddress   = "255.255.255.255"
    }
  }
}

# ARM の種類の表に無い種類
resource "azapi_resource" "unlisted" {
  type                      = "Microsoft.Foo/bars@2024-01-01"
  name                      = "unlisted"
  parent_id                 = azapi_resource.group.id
  schema_validation_enabled = false
  body                      = {}
}
