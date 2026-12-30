# MasushiWeb para Android

La app requiere conexión a `https://www.masushi.cl` y una cuenta administradora.
Los avisos no incluyen datos del cliente. El historial muestra los últimos 14
días; esto no elimina automáticamente los datos guardados en la base de datos.
Marcar un pedido como ingresado no lo reserva mientras se está procesando.

## Preparación

1. Registrar el paquete `cl.masushi.local` en Firebase y colocar su archivo
   `google-services.json` en `android/app/`. El archivo está excluido de Git.
2. Verificar el esquema de producción y aplicar la migración
   `../migrations/20261219_local_order_app.sql` **antes de desplegar** el
   código web: la creación de pedidos necesita la nueva columna.
3. Configurar de forma privada en Vercel `FIREBASE_PROJECT_ID`,
   `FIREBASE_CLIENT_EMAIL` y `FIREBASE_PRIVATE_KEY` para una cuenta de servicio
   autorizada a enviar mensajes FCM. Activar `LOCAL_ORDER_PUSH_ENABLED=true`
   solamente después de completar la configuración. Nunca incluir la clave en
   Git, la aplicación Android ni conversaciones.
4. Desplegar la web y comprobar el acceso de administrador y la recepción de
   notificaciones en un teléfono real antes de usarla con pedidos.

## Compilación de prueba

Con el SDK de Android y JDK 21 configurados, desde `local-mobile`:

```powershell
npx cap sync android
Set-Location android
.\gradlew.bat assembleDebug
```

El APK de prueba se genera en `android/app/build/outputs/apk/debug/`. Una
distribución definitiva necesita una clave de firma de publicación segura y un
procedimiento para conservarla. Android puede impedir avisos si la aplicación se
detiene forzosamente o las notificaciones están desactivadas.

El icono pequeño de notificación es la «M» de Masushi en blanco y transparente,
como exige Android. Se usa tanto con la app abierta como en segundo plano.
Los cambios de ese recurso requieren compilar e instalar una nueva versión de
la aplicación; desplegar solo la web no actualiza el icono del teléfono.
