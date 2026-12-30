# Todo lo que Vin Token necesita en Google Cloud. "terraform destroy" lo borra completo.
terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
  }

  # El estado va en un bucket. Su nombre se pasa con: terraform init -backend-config="bucket=..."
  backend "gcs" {
    prefix = "vin-token"
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

resource "google_project_service" "apis" {
  for_each = toset(["compute.googleapis.com", "container.googleapis.com", "artifactregistry.googleapis.com"])

  service            = each.value
  disable_on_destroy = false
}

# Red propia, separada de lo que haya en el proyecto
resource "google_compute_network" "red" {
  name                    = "vin-token"
  auto_create_subnetworks = false
  depends_on              = [google_project_service.apis]
}

resource "google_compute_subnetwork" "subred" {
  name          = "vin-token"
  ip_cidr_range = "10.10.0.0/24"
  network       = google_compute_network.red.id
}

# Direcciones públicas fijas: la tienda y el pago simulado tienen que saber la suya antes de arrancar
resource "google_compute_address" "publica" {
  for_each = toset(["tienda", "mercadopago"])

  name       = "vin-token-${each.value}"
  depends_on = [google_project_service.apis]
}

# Donde se suben las imágenes de Docker
resource "google_artifact_registry_repository" "imagenes" {
  repository_id = "vin-token"
  location      = var.region
  format        = "DOCKER"
  depends_on    = [google_project_service.apis]
}

# Los nodos usan una cuenta propia, que solo puede escribir logs y leer las imágenes
resource "google_service_account" "nodos" {
  account_id   = "vin-token-nodos"
  display_name = "Nodos de GKE de Vin Token"
}

resource "google_project_iam_member" "nodos" {
  project = var.project_id
  role    = "roles/container.defaultNodeServiceAccount"
  member  = google_service_account.nodos.member
}

resource "google_artifact_registry_repository_iam_member" "nodos" {
  repository = google_artifact_registry_repository.imagenes.name
  location   = var.region
  role       = "roles/artifactregistry.reader"
  member     = google_service_account.nodos.member
}

# En una sola zona: es más barato, y Google bonifica la administración de un clúster así por cuenta
resource "google_container_cluster" "vin_token" {
  name       = "vin-token"
  location   = var.zone
  network    = google_compute_network.red.id
  subnetwork = google_compute_subnetwork.subred.id

  # GKE exige crear un grupo de nodos inicial. Se borra y se usa el de abajo
  remove_default_node_pool = true
  initial_node_count       = 1
  deletion_protection      = false # para que "terraform destroy" lo pueda borrar

  node_config {
    disk_size_gb    = 30
    disk_type       = "pd-standard"
    service_account = google_service_account.nodos.email
  }
  lifecycle {
    ignore_changes = [node_config] # es del grupo inicial, que ya no existe
  }
}

resource "google_container_node_pool" "nodos" {
  name       = "nodos"
  cluster    = google_container_cluster.vin_token.id
  node_count = 2

  node_config {
    machine_type    = "e2-medium"
    disk_size_gb    = 30
    disk_type       = "pd-standard"
    service_account = google_service_account.nodos.email
    oauth_scopes    = ["https://www.googleapis.com/auth/cloud-platform"]
  }

  depends_on = [google_project_iam_member.nodos, google_artifact_registry_repository_iam_member.nodos]
}
