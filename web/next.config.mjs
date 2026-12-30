// standalone copia solo los archivos que la tienda usa, para que la imagen de Docker sea chica. Vercel arma la suya
export default { output: process.env.VERCEL ? undefined : "standalone" };
