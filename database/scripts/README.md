# Scripts de base de datos

Registro de los cambios de PostgreSQL aplicados en producción (Supabase).

## Cómo se aplican

1. Los scripts se ejecutan **a mano** desde el SQL Editor del portal de Supabase, en orden de fecha.
2. Un script siempre se ejecuta **antes** de desplegar el código del frontend que lo necesita. Si el frontend pide columnas que todavía no existen, las consultas fallan.
3. Los scripts son idempotentes (`if not exists`, `create or replace`...), así que ejecutarlos dos veces no rompe nada.
4. Nombre: `YYYY-MM-DD_descripcion_corta.sql`.

No se usa el CLI de Supabase ni migraciones automáticas.

## Estado

| Script | Descripción | Producción |
| --- | --- | --- |
| `2026-09-30_hall_of_fame.sql` | Columnas `hall_of_fame` / `hall_of_fame_date` en `user_game_library` y trigger que limita el Hall de la Fama a 5 juegos | ✅ Aplicado |
| `2026-09-30_single_platinum_target.sql` | Índice único: como mucho un objetivo de platino por usuario (limpia duplicados antes). Opcional: el frontend funciona con o sin él | ✅ Aplicado |
| `2026-09-30_hall_of_fame_max_6.sql` | Amplía el límite del Hall de la Fama de 5 a 6 juegos (redefine la función del trigger) | ⏳ Pendiente |
| `2026-12-16_annual_tier_lists.sql` | Tabla `user_tier_lists` con RLS para almacenar las Tier Lists anuales por usuario y año | ✅ Aplicado |
| `2026-12-16_playtime_history.sql` | Historial privado de horas y funciones de consulta y registro por año | ✅ Aplicado |
| `2026-12-16_public_tier_list_share.sql` | Columna `is_public` en `user_tier_lists` y RPC `get_public_tier_list` para compartir Tier Lists mediante enlace público sin login | ✅ Aplicado |

## Historial de horas

Ejecuta `2026-12-16_playtime_history.sql` antes de actualizar el frontend. Los totales existentes se conservan sin asignar a ningún año. En **Progreso del juego → Editar → Repartir horas por año**, introduce el total de ese año, incluidas las horas que ya se hayan registrado. Para corregir a la baja el total acumulado por debajo de lo repartido, reduce primero las horas del año correspondiente.

La aplicación usa `save_playtime` para guardar el total y el evento en una transacción. Los incrementos de juego se asignan según la fecha de registro en Europe/Madrid. Las correcciones del total no cuentan como actividad. Las escrituras directas a `hours_played` y los clientes antiguos no generan eventos. Al borrar una entrada de la biblioteca se borra también su historial.
