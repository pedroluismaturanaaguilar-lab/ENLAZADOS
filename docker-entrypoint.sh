#!/bin/sh
set -eu

# Asegura que el usuario sin privilegios pueda guardar las fotos y archivos.
mkdir -p /usr/src/app/uploads/photos /usr/src/app/uploads/chat /usr/src/app/uploads/comprobantes /usr/src/app/uploads/publicaciones
chown -R node:node /usr/src/app/uploads

# Ejecuta Node como el usuario sin privilegios definido por la imagen oficial.
exec su-exec node "$@"
