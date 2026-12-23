# Pruebas automáticas

Prueban el panel (PC y celular), y el overlay de OBS con y sin clave, todos abiertos a la vez en Chrome, con:

- un Firebase falso que aplica `database.rules.json` tal cual (quién puede leer y escribir, y qué valores acepta),
- el chat de Twitch, EventSub (follows) y la API de Twitch simulados.

No tocan tu Firebase real ni tu canal.

## Cómo correrlas

Necesitas Node 18 o más y Chrome.

```
cd pruebas
npm init -y
npm i playwright
node test.mjs
```

Al final dice cuántas pasaron (`==== N OK, 0 fallas ====`) y deja tres capturas del panel en esta carpeta.

## Qué revisan

Tiempo exacto con confirmación, subs sin contar doble con varias copias abiertas, regalos masivos, lluvias de bits, multiplicador (tiempo multiplicado, subs +1), chat compartido ignorado, limpieza de candados del registro de subs, cuadros de Subs, Bits y Pesos acumulados con AGREGAR AL TIMER (conversión y redondeo hacia arriba), tiempo total con fecha y hora de Perú (validación, reinicio, mostrar u ocultar), follows (importar seguidores, no farmear unfollow/follow), botones manuales desde el celular, respaldo de la PC si OBS se cae, final del timer, interruptor "Este panel escucha el chat", reglas de Firebase y errores de consola.

## Estadísticas

`estadisticas.html` se prueba aparte con los datos de un extensible real: exporta el JSON de Firebase (Realtime Database > tres puntos > Exportar JSON) y corre:

```
node test-estadisticas.mjs ruta/al/export.json
```

Revisa que solo entren admins, que las cifras salgan bien, que ACTUALIZAR vuelva a leer, que la página no escriba nada en Firebase, que se vea bien en celular y que el botón **Estadísticas** del panel la abra. Las cifras esperadas son las del extensible de diciembre de 2026: con otro export, cambia esos números en la prueba. No subas el export al repo: trae tu token de Twitch.
