# Vin Token en Google Cloud

Terraform crea la infraestructura ([`terraform`](../terraform)) y Helm instala la aplicación, con el
mismo chart que se usa [en la PC](kubernetes.md). La diferencia es la blockchain: acá se usan los
contratos ya publicados en Base Sepolia.

**Estado:** preparado y validado, todavía sin ejecutar en Google Cloud. El chart se probó en un
clúster local leyendo Base Sepolia; falta una compra en pesos con las claves reales de la demo.

## Qué crea Terraform

- Una red propia y dos direcciones públicas fijas: una para la tienda y otra para el pago simulado.
- Un repositorio de imágenes en Artifact Registry.
- Un clúster de GKE en una sola zona, con dos máquinas `e2-medium`.
- Una cuenta de servicio para esas máquinas, que solo puede leer las imágenes y escribir registros.

**Costo estimado:** cerca de 0,10 USD por hora encendido, entre máquinas, discos y direcciones. Con
la prueba gratuita sale del crédito. Google bonifica la administración de un clúster por cuenta.

## Pasos

Se hacen en [Cloud Shell](https://shell.cloud.google.com), la terminal de Google en el navegador,
que ya está conectada a la cuenta.

1. Descargar el proyecto e indicar el de Google Cloud. **Comprobar que sea el propio**:

   ```bash
   git clone https://github.com/dboscaglia/vin-token-app.git && cd vin-token-app
   export TF_VAR_project_id="ID-DE-TU-PROYECTO"
   gcloud config set project "$TF_VAR_project_id"
   ```

2. Crear el bucket donde Terraform anota lo que creó, y ver el plan antes de aceptarlo:

   ```bash
   gcloud storage buckets create "gs://$TF_VAR_project_id-tfstate" --location=us-central1 --uniform-bucket-level-access
   terraform -chdir=terraform init -backend-config="bucket=$TF_VAR_project_id-tfstate"
   terraform -chdir=terraform apply
   ```

3. Construir y subir las imágenes, con el número de commit como versión:

   ```bash
   AR=$(terraform -chdir=terraform output -raw imagenes)
   TAG=$(git rev-parse --short HEAD)
   gcloud auth configure-docker us-central1-docker.pkg.dev --quiet
   for s in api web mercadopago-simulado; do docker build -t "$AR/$s:$TAG" $s && docker push "$AR/$s:$TAG"; done
   ```

4. Conectar `kubectl` y crear las claves. La frase es `FRASE_DEMO`, la de las cuentas de prueba de
   Base Sepolia. Se escribe a mano y no se ve en la pantalla:

   ```bash
   $(terraform -chdir=terraform output -raw conectar_kubectl)
   kubectl create namespace vin-token
   read -rsp "FRASE_DEMO: " FRASE; echo
   clave() { docker run --rm --entrypoint cast ghcr.io/foundry-rs/foundry:v1.11.0 wallet private-key "$FRASE" "$1"; }
   kubectl create secret generic vin-token -n vin-token --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 16)" --from-literal=S3_ACCESS_KEY="$(openssl rand -hex 8)" --from-literal=S3_SECRET_KEY="$(openssl rand -hex 16)" --from-literal=RELAYER_PRIVATE_KEY="$(clave 7)" --from-literal=CUSTODIO_PRIVATE_KEY="$(clave 8)" --from-literal=CUSTODIA_FRASE="$FRASE"
   unset FRASE
   ```

5. Instalar:

   ```bash
   TIENDA=$(terraform -chdir=terraform output -raw ip_tienda)
   MP=$(terraform -chdir=terraform output -raw ip_mercadopago)
   helm upgrade --install vin-token helm/charts/vin-token -n vin-token --wait --timeout 10m \
     -f helm/charts/vin-token/values-gke.yaml \
     --set-file contratos=contracts/deployments/84532.json \
     --set imagenes.repositorio="$AR",imagenes.tag="$TAG",ips.tienda="$TIENDA",ips.mercadopago="$MP" \
     --set urls.tienda="http://$TIENDA:3000",urls.mercadopago="http://$MP:5000"
   echo "http://$TIENDA:3000"
   ```

## Borrar todo

Al terminar cada prueba, para no gastar. Primero la aplicación, porque Kubernetes crea discos y
balanceadores que Terraform no conoce:

```bash
helm uninstall vin-token -n vin-token --wait
kubectl delete pvc --all -n vin-token
terraform -chdir=terraform destroy
gcloud compute disks list
```

La última lista tiene que quedar vacía.

## Límites

- La tienda se publica con `http`, sin candado: para `https` hace falta un dominio. Usar solo datos inventados.
- El pago es el simulado, y queda abierto a cualquiera que tenga la dirección. Lo único que se puede
  gastar es el fondo de VINPAY de prueba.
