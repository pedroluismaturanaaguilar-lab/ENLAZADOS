# Publicación en Railway

El servicio web usa el `Dockerfile` del proyecto y escucha en el valor que Railway entregue en `PORT`. La comprobación de salud es `/api/salud`.

## Servicios y variables

- Añade un servicio PostgreSQL en el mismo proyecto Railway y enlaza su variable privada `DATABASE_URL` al servicio web.
- Configura `NODE_ENV=production`.
- Configura `GEOAPIFY_API_KEY` en Variables del servicio web con la clave de Geoapify; el `.env` local no se copia a la imagen ni a Railway.
- Genera valores secretos diferentes para `JWT_SECRET` y `DATA_ENCRYPTION_KEY`, de al menos 32 caracteres. Conserva `DATA_ENCRYPTION_KEY` en un gestor seguro: cambiarla impide leer los datos privados ya cifrados.
- Opcionalmente configura `ADMIN_EMAIL`, `ADMIN_INITIAL_NAME` y `ADMIN_INITIAL_PASSWORD` para crear la primera cuenta administradora. Usa una contraseña larga y única.
- No configures `DB_HOST`, `DB_USER` ni `DB_PASSWORD` si `DATABASE_URL` ya está enlazada.

## Archivos y fotografías

Railway no conserva los archivos escritos en el disco efímero del contenedor después de ciertos despliegues. Para conservar fotos, portadas, archivos de chat y publicaciones, crea un volumen persistente para el servicio web y móntalo en `/usr/src/app/uploads`.

## Nombre y buscadores

El sitio presenta el nombre y el logo de ENLAZADOS, metadatos de descripción y Open Graph, y permite el rastreo público excepto en las rutas administrativas y de API. Para que aparezca en resultados de búsqueda, el servicio debe estar desplegado en un dominio público y los buscadores deben rastrearlo; el código no puede garantizar el tiempo de indexación.
