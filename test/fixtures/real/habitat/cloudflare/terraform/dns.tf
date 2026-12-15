resource "cloudflare_dns_record" "a_wildcard_local_3837c8" {
  zone_id = local.zone_id
  name    = "*.local.habitat.network"
  type    = "A"
  content = "127.0.0.1"
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "a_local_d6d7bb" {
  zone_id = local.zone_id
  name    = "local.habitat.network"
  type    = "A"
  content = "127.0.0.1"
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "cname_google6c1a69da68acf158_95ffd1" {
  zone_id = local.zone_id
  name    = "google6c1a69da68acf158.habitat.network"
  type    = "CNAME"
  content = "google.com"
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "cname_5cf28d" {
  zone_id = local.zone_id
  name    = "habitat.network"
  type    = "CNAME"
  content = "habitat-network.github.io"
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "cname_wildcard_id_4c167f" {
  zone_id = local.zone_id
  name    = "*.id.habitat.network"
  type    = "CNAME"
  content = "id.habitat.network"
  ttl     = 1
  proxied = true
}


resource "cloudflare_dns_record" "cname_pear_48ae55" {
  zone_id = local.zone_id
  name    = "pear.habitat.network"
  type    = "CNAME"
  content = "ghs.googlehosted.com"
  ttl     = 1
  proxied = false
  comment = "cloud run"
}


resource "cloudflare_dns_record" "cname_sap_chalk_e47263" {
  zone_id = local.zone_id
  name    = "sap.chalk.habitat.network"
  type    = "CNAME"
  content = "ghs.googlehosted.com"
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "cname_www_dc20b9" {
  zone_id = local.zone_id
  name    = "www.habitat.network"
  type    = "CNAME"
  content = "habitat-network.github.io"
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "mx_17bd69" {
  zone_id  = local.zone_id
  name     = "habitat.network"
  type     = "MX"
  content  = "route3.mx.cloudflare.net"
  ttl      = 1
  proxied  = false
  priority = 47
}


resource "cloudflare_dns_record" "mx_8a663d" {
  zone_id  = local.zone_id
  name     = "habitat.network"
  type     = "MX"
  content  = "route2.mx.cloudflare.net"
  ttl      = 1
  proxied  = false
  priority = 87
}


resource "cloudflare_dns_record" "mx_b671c1" {
  zone_id  = local.zone_id
  name     = "habitat.network"
  type     = "MX"
  content  = "route1.mx.cloudflare.net"
  ttl      = 1
  proxied  = false
  priority = 7
}


resource "cloudflare_dns_record" "mx_send_331824" {
  zone_id  = local.zone_id
  name     = "send.habitat.network"
  type     = "MX"
  content  = "feedback-smtp.us-east-1.amazonses.com"
  ttl      = 3600
  proxied  = false
  priority = 10
}


resource "cloudflare_dns_record" "txt_atproto_946746" {
  zone_id = local.zone_id
  name    = "_atproto.habitat.network"
  type    = "TXT"
  content = "\"did=did:plc:ss2uhsajrstfhkq73fteu4zz\""
  ttl     = 1
  proxied = false
}

resource "cloudflare_dns_record" "txt_lexicon" {
  zone_id = local.zone_id
  name    = "_lexicon.habitat.network"
  type    = "TXT"
  content = "\"did=did:plc:v3amhno5wvyfams6aioqqj66\""
  ttl     = 1
  proxied = false
}

# network.habitat.docs.comments has the NSID authority docs.habitat.network.
resource "cloudflare_dns_record" "txt_lexicon_docs" {
  zone_id = local.zone_id
  name    = "_lexicon.docs.habitat.network"
  type    = "TXT"
  content = "\"did=did:plc:v3amhno5wvyfams6aioqqj66\""
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "txt_cf2024_1_domainkey_4572dc" {
  zone_id = local.zone_id
  name    = "cf2024-1._domainkey.habitat.network"
  type    = "TXT"
  content = "\"v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAiweykoi+o48IOGuP7GR3X0MOExCUDY/BCRHoWBnh3rChl7WhdyCxW3jgq1daEjPPqoi7sJvdg5hEQVsgVRQP4DcnQDVjGMbASQtrY4WmB1VebF+RPJB2ECPsEDTpeiI5ZyUAwJaVX7r6bznU67g7LvFq35yIo4sdlmtZGV+i0H4cpYH9+3JJ78k\" \"m4KXwaf9xUJCWF6nxeD+qG6Fyruw1Qlbds2r85U9dkNDVAS3gioCvELryh1TxKGiVTkg4wqHTyHfWsp7KD3WQHYJn0RyfJJu6YEmL77zonn7p2SRMvTMP3ZEXibnC9gz3nnhR6wcYL8Q7zXypKTMD58bTixDSJwIDAQAB\""
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "txt_3b0856" {
  zone_id = local.zone_id
  name    = "habitat.network"
  type    = "TXT"
  content = "\"google-site-verification=wzOgqNbpJPWkPVGGXt7ANZJo8QmJIjEAf52MZy11sqM\""
  ttl     = 3600
  proxied = false
}


resource "cloudflare_dns_record" "txt_db2cab" {
  zone_id = local.zone_id
  name    = "habitat.network"
  type    = "TXT"
  content = "\"google-site-verification=d54jWxZuJkl17dC_vsTF3-IlpxRgsAJWkh4XQTDRUQE\""
  ttl     = 3600
  proxied = false
}


resource "cloudflare_dns_record" "txt_d79501" {
  zone_id = local.zone_id
  name    = "habitat.network"
  type    = "TXT"
  content = "\"v=spf1 include:_spf.mx.cloudflare.net include:_spf.google.com ~all\""
  ttl     = 1
  proxied = false
}


resource "cloudflare_dns_record" "txt_resend_domainkey_db60b3" {
  zone_id = local.zone_id
  name    = "resend._domainkey.habitat.network"
  type    = "TXT"
  content = "\"p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDGQ9p/Rg9QFMMNY+P6mteJsjDAmVlzAnc9drfC+5tQx2kEjXRUKS4dFB20yNasRepMg12CsjKVxfAlppG8f/E85cLCMaYMkXjKVJZh74njw5i+n0eV90uXM3sKqFwY5hWxH5cx1UlPRhxeprcTSdtgjstjLSsBgQKqxQ/80fNV8QIDAQAB\""
  ttl     = 3600
  proxied = false
}


resource "cloudflare_dns_record" "txt_send_69fa85" {
  zone_id = local.zone_id
  name    = "send.habitat.network"
  type    = "TXT"
  content = "\"v=spf1 include:amazonses.com ~all\""
  ttl     = 3600
  proxied = false
}

