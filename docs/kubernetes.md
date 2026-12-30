# Vin Token en Kubernetes

Con Docker Compose, los contenedores corren en una sola máquina. Kubernetes hace lo mismo en
un clúster: si un contenedor se cae lo reemplaza, y si hay mucha carga suma copias.
Toda la configuración está en un chart de Helm: [`helm/charts/vin-token`](../helm/charts/vin-token).

## Qué corre

| Servicio | Tipo | Por qué |
|---|---|---|
| `web` (tienda) | Deployment, de 1 a 3 copias | No guarda datos: cualquier copia da lo mismo |
| `api` | StatefulSet con disco | Guarda las direcciones de los contratos que publicó |
| `db` (PostgreSQL) | StatefulSet con disco | Guarda las cuentas y las órdenes |
| `storage` (SeaweedFS) | StatefulSet con disco | Guarda archivos |
| `chain` (Anvil) | StatefulSet con disco | Guarda la blockchain local |
| `mercadopago` (simulado) | Deployment | Guarda todo en memoria, alcanza para probar |

- **initContainer:** antes de arrancar la API, un contenedor publica los contratos y termina. Si ya
  están publicados, no hace nada. Es el servicio `deploy` de Compose.
- **Secret:** las contraseñas se crean en el clúster y no están en el repositorio.
- **HorizontalPodAutoscaler:** suma copias de la tienda cuando el uso de CPU pasa el 60 % de lo pedido.

## Levantarlo en la PC

Hacen falta Docker, `kubectl`, [Helm](https://helm.sh/docs/intro/install/) y
[k3d](https://k3d.io/stable/#installation), que arma un clúster dentro de Docker. Los comandos van
en la terminal de WSL, desde la raíz del repositorio. Usa otros puertos que Compose, así que
pueden estar los dos prendidos.

1. Crear el clúster:

   ```bash
   k3d cluster create vin-token --agents 1 --wait -p "127.0.0.1:3100:3000@loadbalancer" -p "127.0.0.1:8646:8545@loadbalancer" -p "127.0.0.1:5100:5000@loadbalancer"
   ```

2. Construir las imágenes y copiarlas al clúster, que no ve las de Docker:

   ```bash
   for s in api web contracts mercadopago-simulado; do docker build -t vin-token/$s:local $s; done
   k3d image import -c vin-token vin-token/api:local vin-token/web:local vin-token/contracts:local vin-token/mercadopago-simulado:local
   ```

3. Crear las contraseñas, al azar. Se hace una sola vez, porque la base guarda la primera:

   ```bash
   kubectl create namespace vin-token
   kubectl create secret generic vin-token -n vin-token --from-literal=POSTGRES_PASSWORD="$(openssl rand -hex 16)" --from-literal=S3_ACCESS_KEY="$(openssl rand -hex 8)" --from-literal=S3_SECRET_KEY="$(openssl rand -hex 16)"
   ```

4. Instalar la aplicación:

   ```bash
   helm upgrade --install vin-token helm/charts/vin-token -n vin-token --wait --timeout 8m
   kubectl get pods,pvc,hpa -n vin-token
   ```

La tienda queda en <http://localhost:3100>. La primera vez tarda unos minutos, porque el clúster
descarga PostgreSQL, SeaweedFS y Foundry.

Para comprar, conviene usar una cuenta y pagar en pesos. MetaMask no distingue esta blockchain de
la de Compose, porque las dos tienen el número 31337: usaría la que ya tenga configurada.

## Comprobar que se recupera

Después de una compra, borrar los pods con datos:

```bash
kubectl delete pod db-0 chain-0 api-0 -n vin-token
kubectl get pods -n vin-token -w
```

Kubernetes los crea de nuevo con los mismos discos, y la compra sigue ahí.

## Comprobar que escala

Un pod que pide la página sin parar durante un minuto:

```bash
kubectl run carga -n vin-token --image=node:24-alpine --restart=Never -- node -e 'const f=Date.now()+60000;const w=async()=>{while(Date.now()<f)await fetch("http://web:3000").catch(()=>{})};for(let i=0;i<15;i++)w()'
kubectl get hpa web -n vin-token -w
kubectl delete pod carga -n vin-token
```

La columna `REPLICAS` sube hasta 3 y vuelve a 1 unos cinco minutos después.

## Apagarlo

```bash
k3d cluster stop vin-token     # lo apaga y conserva los datos
k3d cluster delete vin-token   # lo borra con sus datos
```

## Límites

- Es la versión local. Anvil firma por sus cuentas de prueba a cualquiera que se lo pida, así que
  esa blockchain no se publica en internet: [en Google Cloud](google-cloud.md) se usa Base Sepolia.
- La API y la base tienen una sola copia: si se reemplazan, hay unos segundos sin servicio.
