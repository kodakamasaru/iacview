# 複数 NIC の VM とスケールセットの実 plan。ダミーの認証情報で plan だけを取る（apply しない）。
# トークンは model/fixtures/azure/fake-msi.mjs が返す。取り方は同じファイルの先頭のとおりで、Azure には接続しない。
terraform {
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "5.12.0"
    }
  }
}

provider "azurerm" {
  features {}
  subscription_id                 = "00000000-0000-0000-0000-000000000000"
  tenant_id                       = "00000000-0000-0000-0000-000000000000"
  use_msi                         = true
  use_cli                         = false
  msi_endpoint                    = "http://127.0.0.1:8977/metadata/identity/oauth2/token"
  resource_provider_registrations = "none"
}

locals {
  location = "japaneast"
  ssh_key  = "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQDF030ujGxDgrduvDIZpg1PbW/v6WlkeAgssFGZxgs1kTwWRtkU82XgqdYbapyg4PZcu/Rbq/k4gMrevBPA6cyIH0m6N1jzFwRoxaj2d5cX4uYbUcm3GMj7iJ3mE8Uz/Cpq6a8Ze4oUl5wOMAYuYqC4ekoIlz7onupKFHajwwvkM2uP390GoeMCUwLXny7TQyLdEuFgmEkb0VFMudndg88KOyTAVPvGrgI+qbqPne5D1xDxRxFfZll05Txo9i9i5+kvcgTfyqStzR8ZGRDyiU6bmTNZJxTUPiVHvSa286pLhf8FcR12o5E3zIjOyeeyxlIxkAjju083/zQDqrPd4Ay7 demo"
  image = {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }
}

resource "azurerm_resource_group" "main" {
  name     = "multi-nic-rg"
  location = local.location
}

resource "azurerm_virtual_network" "main" {
  name                = "multi-nic-vnet"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name
  address_space       = ["10.0.0.0/16"]
}

resource "azurerm_subnet" "front" {
  name                 = "front"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.1.0/24"]
}

resource "azurerm_subnet" "back" {
  name                 = "back"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.2.0/24"]
}

# どの通信も許可しない NSG
resource "azurerm_network_security_group" "closed" {
  name                = "closed"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name
}

resource "azurerm_subnet_network_security_group_association" "back" {
  subnet_id                 = azurerm_subnet.back.id
  network_security_group_id = azurerm_network_security_group.closed.id
}

resource "azurerm_network_security_group" "rdp" {
  name                = "rdp"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name

  security_rule {
    name                       = "rdp"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "3389"
    source_address_prefix      = "*"
    destination_address_prefix = "*"
  }
}

resource "azurerm_public_ip" "a" {
  name                = "a"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name
  allocation_method   = "Static"
}

resource "azurerm_public_ip" "b" {
  name                = "b"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name
  allocation_method   = "Static"
}

# 公開 VM: 公開 IP の NIC は開いた NSG、もう 1 つの NIC は閉じたサブネット
resource "azurerm_network_interface" "open_front" {
  name                = "open-front"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name

  ip_configuration {
    name                          = "ip"
    subnet_id                     = azurerm_subnet.front.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.a.id
  }
}

resource "azurerm_network_interface_security_group_association" "open_front" {
  network_interface_id      = azurerm_network_interface.open_front.id
  network_security_group_id = azurerm_network_security_group.rdp.id
}

resource "azurerm_network_interface" "open_back" {
  name                = "open-back"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name

  ip_configuration {
    name                          = "ip"
    subnet_id                     = azurerm_subnet.back.id
    private_ip_address_allocation = "Dynamic"
  }
}

resource "azurerm_linux_virtual_machine" "open" {
  name                  = "open"
  location              = local.location
  resource_group_name   = azurerm_resource_group.main.name
  size                  = "Standard_B2s"
  admin_username        = "azureuser"
  network_interface_ids = [azurerm_network_interface.open_front.id, azurerm_network_interface.open_back.id]

  admin_ssh_key {
    username   = "azureuser"
    public_key = local.ssh_key
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = local.image.publisher
    offer     = local.image.offer
    sku       = local.image.sku
    version   = local.image.version
  }
}

# 閉じた VM: 開いた NSG は公開 IP の無い NIC に付き、公開 IP の NIC は閉じたサブネット
resource "azurerm_network_interface" "shut_public" {
  name                = "shut-public"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name

  ip_configuration {
    name                          = "ip"
    subnet_id                     = azurerm_subnet.back.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.b.id
  }
}

resource "azurerm_network_interface" "shut_private" {
  name                = "shut-private"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name

  ip_configuration {
    name                          = "ip"
    subnet_id                     = azurerm_subnet.front.id
    private_ip_address_allocation = "Dynamic"
  }
}

resource "azurerm_network_interface_security_group_association" "shut_private" {
  network_interface_id      = azurerm_network_interface.shut_private.id
  network_security_group_id = azurerm_network_security_group.rdp.id
}

resource "azurerm_linux_virtual_machine" "shut" {
  name                  = "shut"
  location              = local.location
  resource_group_name   = azurerm_resource_group.main.name
  size                  = "Standard_B2s"
  admin_username        = "azureuser"
  network_interface_ids = [azurerm_network_interface.shut_public.id, azurerm_network_interface.shut_private.id]

  admin_ssh_key {
    username   = "azureuser"
    public_key = local.ssh_key
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = local.image.publisher
    offer     = local.image.offer
    sku       = local.image.sku
    version   = local.image.version
  }
}

# 公開スケールセット: 先頭の NIC は開いた NSG と公開 IP、2 つ目の NIC は閉じたサブネット
resource "azurerm_linux_virtual_machine_scale_set" "open" {
  name                = "open-set"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "Standard_B2s"
  instances           = 2
  admin_username      = "azureuser"

  admin_ssh_key {
    username   = "azureuser"
    public_key = local.ssh_key
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = local.image.publisher
    offer     = local.image.offer
    sku       = local.image.sku
    version   = local.image.version
  }

  network_interface {
    name                      = "front"
    primary                   = true
    network_security_group_id = azurerm_network_security_group.rdp.id

    ip_configuration {
      name      = "ip"
      primary   = true
      subnet_id = azurerm_subnet.front.id

      public_ip_address {
        name = "pip"
      }
    }
  }

  network_interface {
    name = "back"

    ip_configuration {
      name      = "ip"
      subnet_id = azurerm_subnet.back.id
    }
  }
}

# 閉じたスケールセット: 開いた NSG は公開 IP の無い NIC に付く
resource "azurerm_linux_virtual_machine_scale_set" "shut" {
  name                = "shut-set"
  location            = local.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "Standard_B2s"
  instances           = 2
  admin_username      = "azureuser"

  admin_ssh_key {
    username   = "azureuser"
    public_key = local.ssh_key
  }

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = local.image.publisher
    offer     = local.image.offer
    sku       = local.image.sku
    version   = local.image.version
  }

  network_interface {
    name    = "back"
    primary = true

    ip_configuration {
      name      = "ip"
      primary   = true
      subnet_id = azurerm_subnet.back.id

      public_ip_address {
        name = "pip"
      }
    }
  }

  network_interface {
    name                      = "front"
    network_security_group_id = azurerm_network_security_group.rdp.id

    ip_configuration {
      name      = "ip"
      subnet_id = azurerm_subnet.front.id
    }
  }
}
