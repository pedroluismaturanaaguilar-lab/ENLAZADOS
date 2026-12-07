# Configuración de Geoapify en Railway

El servicio del servidor lee la clave desde `GEOAPIFY_API_KEY`. En Railway, abre el servicio web, ve a **Variables** y crea esa variable con la clave entregada por el propietario. La clave también está configurada en el `.env` local, archivo que se excluye del control de versiones y de la imagen Docker. No la publiques ni la incluyas en JavaScript servido al navegador.

La búsqueda debe invocarse desde el servidor para mantener la clave privada. El helper en `src/services/geoapify.js` resuelve primero la ciudad en Colombia y luego consulta establecimientos cercanos, normaliza sus datos y elimina resultados duplicados.

El servidor usa Geoapify para geocodificar ciudades, buscar lugares dentro del límite municipal devuelto por el servicio y generar rutas en automóvil, motocicleta o a pie. Leaflet carga mosaicos Geoapify a través de `/mapa/tiles/...`; la API key se conserva en el servidor y nunca se envía al navegador. El mapa atribuye a Geoapify y OpenStreetMap.

La variable `GEOAPIFY_API_KEY` habilita búsquedas, rutas y mosaicos. Si restringes la clave desde Geoapify, permite los servicios Places, Geocoding, Routing y Map Tiles para las solicitudes del servidor.
