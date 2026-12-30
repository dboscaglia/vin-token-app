output "imagenes" {
  description = "Prefijo de las imágenes en Artifact Registry"
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.imagenes.repository_id}"
}

output "ip_tienda" {
  value = google_compute_address.publica["tienda"].address
}

output "ip_mercadopago" {
  value = google_compute_address.publica["mercadopago"].address
}

output "conectar_kubectl" {
  description = "Comando para que kubectl use este clúster"
  value       = "gcloud container clusters get-credentials ${google_container_cluster.vin_token.name} --zone ${var.zone} --project ${var.project_id}"
}
