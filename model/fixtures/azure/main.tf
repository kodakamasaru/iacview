# Azure の実 plan のフィクスチャ。ダミーの認証情報で plan だけを取る（apply しない）。
# トークンは fake-msi.mjs が返す。取り方は fake-msi.mjs の先頭のとおりで、Azure には接続しない。
# 公開 VM、公開ストレージ、Contributor の広い権限、Web App など、同じ考え方の指摘が出る構成。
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
}

resource "azurerm_resource_group" "main" {
  name     = "demo-rg"
  location = local.location
}

# ---------- ネットワーク ----------

resource "azurerm_virtual_network" "main" {
  name                = "demo-vnet"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  address_space       = ["10.0.0.0/16"]
}

resource "azurerm_subnet" "web" {
  name                 = "web"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.1.0/24"]
}

resource "azurerm_subnet" "app" {
  name                 = "app"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.2.0/24"]
}

resource "azurerm_subnet" "integration" {
  name                 = "integration"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.3.0/24"]

  delegation {
    name = "web"
    service_delegation {
      name = "Microsoft.Web/serverFarms"
    }
  }
}

resource "azurerm_subnet" "bastion" {
  name                 = "AzureBastionSubnet"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.4.0/26"]
}

resource "azurerm_subnet" "aks" {
  name                 = "aks"
  resource_group_name  = azurerm_resource_group.main.name
  virtual_network_name = azurerm_virtual_network.main.name
  address_prefixes     = ["10.0.8.0/22"]
}

# サブネットの NSG は SSH を全開放する（インラインの規則）
resource "azurerm_network_security_group" "web" {
  name                = "web-nsg"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name

  security_rule {
    name                       = "ssh"
    priority                   = 100
    direction                  = "Inbound"
    access                     = "Allow"
    protocol                   = "Tcp"
    source_port_range          = "*"
    destination_port_range     = "22"
    source_address_prefix      = "Internet"
    destination_address_prefix = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "web" {
  subnet_id                 = azurerm_subnet.web.id
  network_security_group_id = azurerm_network_security_group.web.id
}

# NIC の NSG は HTTPS を別の規則で許可し、より優先度の高い拒否で 22 番を塞ぐ
resource "azurerm_network_security_group" "app" {
  name                = "app-nsg"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
}

resource "azurerm_network_security_rule" "deny_ssh" {
  name                        = "deny-ssh"
  priority                    = 100
  direction                   = "Inbound"
  access                      = "Deny"
  protocol                    = "Tcp"
  source_port_range           = "*"
  destination_port_range      = "22"
  source_address_prefix       = "*"
  destination_address_prefix  = "*"
  resource_group_name         = azurerm_resource_group.main.name
  network_security_group_name = azurerm_network_security_group.app.name
}

resource "azurerm_network_security_rule" "ssh" {
  name                        = "ssh"
  priority                    = 200
  direction                   = "Inbound"
  access                      = "Allow"
  protocol                    = "Tcp"
  source_port_range           = "*"
  destination_port_range      = "22"
  source_address_prefix       = "0.0.0.0/0"
  destination_address_prefix  = "*"
  resource_group_name         = azurerm_resource_group.main.name
  network_security_group_name = azurerm_network_security_group.app.name
}

resource "azurerm_network_security_rule" "https" {
  name                        = "https"
  priority                    = 300
  direction                   = "Inbound"
  access                      = "Allow"
  protocol                    = "Tcp"
  source_port_range           = "*"
  destination_port_range      = "443"
  source_address_prefix       = "*"
  destination_address_prefix  = "*"
  resource_group_name         = azurerm_resource_group.main.name
  network_security_group_name = azurerm_network_security_group.app.name
}

# ---------- VM ----------

resource "azurerm_public_ip" "vm" {
  name                = "vm-pip"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  allocation_method   = "Static"
  sku                 = "Standard"
}

# 公開 VM: 外部アドレスがあり、サブネットの NSG が SSH を開けている。権限はシステム割り当ての ID
resource "azurerm_network_interface" "public" {
  name                = "public-nic"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name

  ip_configuration {
    name                          = "ipconfig"
    subnet_id                     = azurerm_subnet.web.id
    private_ip_address_allocation = "Dynamic"
    public_ip_address_id          = azurerm_public_ip.vm.id
  }
}

resource "azurerm_linux_virtual_machine" "public" {
  name                            = "public-vm"
  location                        = azurerm_resource_group.main.location
  resource_group_name             = azurerm_resource_group.main.name
  size                            = "Standard_B2s"
  admin_username                  = "azureuser"
  admin_password                  = "Dummy-password-1"
  disable_password_authentication = false
  network_interface_ids           = [azurerm_network_interface.public.id]

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }

  identity {
    type = "SystemAssigned"
  }
}

# 内部の VM: 外部アドレスなし。NIC に NSG を付ける
resource "azurerm_network_interface" "private" {
  name                = "private-nic"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name

  ip_configuration {
    name                          = "ipconfig"
    subnet_id                     = azurerm_subnet.app.id
    private_ip_address_allocation = "Dynamic"
  }
}

resource "azurerm_network_interface_security_group_association" "private" {
  network_interface_id      = azurerm_network_interface.private.id
  network_security_group_id = azurerm_network_security_group.app.id
}

resource "azurerm_user_assigned_identity" "worker" {
  name                = "worker-id"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
}

resource "azurerm_linux_virtual_machine" "private" {
  name                            = "private-vm"
  location                        = azurerm_resource_group.main.location
  resource_group_name             = azurerm_resource_group.main.name
  size                            = "Standard_B2s"
  admin_username                  = "azureuser"
  admin_password                  = "Dummy-password-1"
  disable_password_authentication = false
  network_interface_ids           = [azurerm_network_interface.private.id]

  os_disk {
    caching              = "ReadWrite"
    storage_account_type = "Standard_LRS"
  }

  source_image_reference {
    publisher = "Canonical"
    offer     = "ubuntu-24_04-lts"
    sku       = "server"
    version   = "latest"
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.worker.id]
  }
}

# ---------- 入口 ----------

resource "azurerm_public_ip" "lb" {
  name                = "lb-pip"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_lb" "public" {
  name                = "public-lb"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  sku                 = "Standard"

  frontend_ip_configuration {
    name                 = "frontend"
    public_ip_address_id = azurerm_public_ip.lb.id
  }
}

resource "azurerm_lb_backend_address_pool" "public" {
  name            = "backend"
  loadbalancer_id = azurerm_lb.public.id
}

resource "azurerm_network_interface_backend_address_pool_association" "private" {
  network_interface_id    = azurerm_network_interface.private.id
  ip_configuration_name   = "ipconfig"
  backend_address_pool_id = azurerm_lb_backend_address_pool.public.id
}

resource "azurerm_public_ip" "bastion" {
  name                = "bastion-pip"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  allocation_method   = "Static"
  sku                 = "Standard"
}

resource "azurerm_bastion_host" "main" {
  name                = "demo-bastion"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name

  ip_configuration {
    name                 = "ipconfig"
    subnet_id            = azurerm_subnet.bastion.id
    public_ip_address_id = azurerm_public_ip.bastion.id
  }
}

# ---------- Web App ----------

resource "azurerm_service_plan" "main" {
  name                = "demo-plan"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  os_type             = "Linux"
  sku_name            = "P1v3"
}

# 公開の Web App。VNet 統合で integration サブネットを通る
resource "azurerm_linux_web_app" "public" {
  name                      = "demo-web"
  location                  = azurerm_resource_group.main.location
  resource_group_name       = azurerm_resource_group.main.name
  service_plan_id           = azurerm_service_plan.main.id
  virtual_network_subnet_id = azurerm_subnet.integration.id

  site_config {}

  identity {
    type = "SystemAssigned"
  }

  app_settings = {
    STORAGE_ACCOUNT = azurerm_storage_account.public.name
  }
}

# 閉じた Web App
resource "azurerm_linux_web_app" "closed" {
  name                          = "demo-admin"
  location                      = azurerm_resource_group.main.location
  resource_group_name           = azurerm_resource_group.main.name
  service_plan_id               = azurerm_service_plan.main.id
  public_network_access_enabled = false

  site_config {}
}

# ---------- データ ----------

# 公開ストレージ: 匿名で読めるコンテナがある
resource "azurerm_storage_account" "public" {
  name                            = "demopublicsa"
  location                        = azurerm_resource_group.main.location
  resource_group_name             = azurerm_resource_group.main.name
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  allow_nested_items_to_be_public = true
}

resource "azurerm_storage_container" "public" {
  name                  = "assets"
  storage_account_id    = azurerm_storage_account.public.id
  container_access_type = "blob"
}

# 閉じたストレージ: Private Endpoint で接続する
resource "azurerm_storage_account" "closed" {
  name                            = "democlosedsa"
  location                        = azurerm_resource_group.main.location
  resource_group_name             = azurerm_resource_group.main.name
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  public_network_access           = "Disabled"
  allow_nested_items_to_be_public = false
}

resource "azurerm_private_endpoint" "storage" {
  name                = "storage-pe"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  subnet_id           = azurerm_subnet.app.id

  private_service_connection {
    name                           = "storage"
    private_connection_resource_id = azurerm_storage_account.closed.id
    subresource_names              = ["blob"]
    is_manual_connection           = false
  }
}

# 既定の拒否で閉じたストレージ
resource "azurerm_storage_account" "ruled" {
  name                     = "demoruledsa"
  location                 = azurerm_resource_group.main.location
  resource_group_name      = azurerm_resource_group.main.name
  account_tier             = "Standard"
  account_replication_type = "LRS"
}

resource "azurerm_storage_account_network_rules" "ruled" {
  storage_account_id = azurerm_storage_account.ruled.id
  default_action     = "Deny"
}

# SQL: 全アドレスを許可するファイアウォールの規則
resource "azurerm_mssql_server" "open" {
  name                         = "demo-sql-open"
  location                     = azurerm_resource_group.main.location
  resource_group_name          = azurerm_resource_group.main.name
  version                      = "12.0"
  administrator_login          = "sqladmin"
  administrator_login_password = "Dummy-password-1"
}

resource "azurerm_mssql_firewall_rule" "open" {
  name             = "all"
  server_id        = azurerm_mssql_server.open.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "255.255.255.255"
}

# SQL: Azure 内のサービスの許可だけ
resource "azurerm_mssql_server" "azure_only" {
  name                         = "demo-sql-internal"
  location                     = azurerm_resource_group.main.location
  resource_group_name          = azurerm_resource_group.main.name
  version                      = "12.0"
  administrator_login          = "sqladmin"
  administrator_login_password = "Dummy-password-1"
}

resource "azurerm_mssql_firewall_rule" "azure_only" {
  name             = "azure"
  server_id        = azurerm_mssql_server.azure_only.id
  start_ip_address = "0.0.0.0"
  end_ip_address   = "0.0.0.0"
}

resource "azurerm_mssql_database" "app" {
  name      = "app"
  server_id = azurerm_mssql_server.azure_only.id
}

# AKS: API サーバーが公開。ノードは aks サブネット
resource "azurerm_kubernetes_cluster" "main" {
  name                = "demo-aks"
  location            = azurerm_resource_group.main.location
  resource_group_name = azurerm_resource_group.main.name
  dns_prefix          = "demo"

  default_node_pool {
    name           = "default"
    node_count     = 1
    vm_size        = "Standard_D2s_v3"
    vnet_subnet_id = azurerm_subnet.aks.id
  }

  identity {
    type = "SystemAssigned"
  }

  network_profile {
    network_plugin = "azure"
  }

  node_provisioning_profile {
    mode = "Manual"
  }
}

# ---------- 権限 ----------

# サブスクリプション全体の Contributor
resource "azurerm_role_assignment" "public_contributor" {
  scope                = "/subscriptions/00000000-0000-0000-0000-000000000000"
  role_definition_name = "Contributor"
  principal_id         = azurerm_linux_virtual_machine.public.identity[0].principal_id
}

# 1 つのストレージへの組み込みロール。範囲不明
resource "azurerm_role_assignment" "worker_reader" {
  scope                = azurerm_storage_account.closed.id
  role_definition_name = "Storage Blob Data Reader"
  principal_id         = azurerm_user_assigned_identity.worker.principal_id
}

# Web App に、1 つのストレージの Contributor
resource "azurerm_role_assignment" "web_storage" {
  scope                = azurerm_storage_account.public.id
  role_definition_name = "Contributor"
  principal_id         = azurerm_linux_web_app.public.identity[0].principal_id
}

# リソースグループの Reader。スタックの外の主体
resource "azurerm_role_assignment" "external_reader" {
  scope                = azurerm_resource_group.main.id
  role_definition_name = "Reader"
  principal_id         = "11111111-1111-1111-1111-111111111111"
}
