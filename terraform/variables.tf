variable "project_id" {
  description = "Id del proyecto de Google Cloud. Sin valor por defecto, para no crear nada en el proyecto equivocado"
  type        = string
}

variable "region" {
  description = "La misma que usa el curso"
  type        = string
  default     = "us-central1"
}

variable "zone" {
  type    = string
  default = "us-central1-a"
}
