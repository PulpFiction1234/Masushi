# Migraciones

Las migraciones son historial de cambios de la base de datos. Verifica cuáles
están aplicadas antes de ejecutar alguna y conserva los datos existentes.

Para avisos de pedidos y protección de administradores, consulta
[la guía de despliegue](../DEPLOY-GUIDE.md). La antigua cola genérica de
mensajes y su worker de demostración ya no se usan; sus tablas históricas no
se eliminan. La migración de product overrides debe tratarse por separado.

La migración `20261206_prevent_duplicate_order_whatsapp.sql` sigue siendo
necesaria por su índice de idempotencia, aunque ya no se envíe WhatsApp.
Los reintentos de una pestaña usan la misma clave; las pestañas o dispositivos
distintos tienen claves independientes.
