# Despliegue

## Pedidos y notificaciones

Los pedidos se guardan para la aplicación del local, que puede recibir avisos
push. La confirmación del cliente se envía por correo. No se envían mensajes
automáticos por WhatsApp; los enlaces para contactar al local siguen disponibles.

Antes de publicar, verifica que esté aplicada la migración existente
`migrations/20261206_prevent_duplicate_order_whatsapp.sql`: su índice único
evita pedidos duplicados con la misma clave. No elimines tablas ni datos históricos.
Conserva también las migraciones de la aplicación del local y la protección de
perfiles administrativos.

El webhook de WhatsApp ya no está disponible. Desactiva su suscripción en Meta
para evitar reintentos de entrega. Las variables privadas de WhatsApp ya no son
necesarias para esta aplicación.

## Variables necesarias

Conserva las variables existentes de Supabase, autenticación, Mapbox, SMTP y
notificaciones push del local. La confirmación por correo usa `SMTP_HOST`,
`SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `FROM_EMAIL`. Las variables privadas
de Supabase incluyen `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`.
