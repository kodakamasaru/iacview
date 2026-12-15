# GCP Instance resource
resource "google_compute_instance" "http_server" {
	name         = "test"
	machine_type = var.machine_type
	zone         = var.zone
	tags         = []
	boot_disk {
		initialize_params {
			image = "ubuntu-os-cloud/ubuntu-2204-lts"
		}
	}

	network_interface {
		network = "default"
		access_config {
			//Ephemeral IP
		}
	}
	// Optional config to make instance ephemeral
/*  scheduling {
		preemptible       = true
		automatic_restart = false
	} */

	// Pass the tunnel token to the GCP server so that the server can install and run the tunnel upon startup.
	metadata_startup_script = templatefile("./install-tunnel.tftpl",
		{
			tunnel_token = data.cloudflare_zero_trust_tunnel_cloudflared_token.gcp_tunnel_token.token
		})
}
