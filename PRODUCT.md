# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Personas de CABA y GBA que quieren ir al cine. Usan Erizo tanto para decidir a último momento qué ver hoy desde el celular como para planificar la semana con anticipación (comparando días, zonas, idiomas y formatos).

## Product Purpose
Juntar en una sola lista los horarios de Cinemark Hoyts, Cinépolis, Showcase, Atlas y Multiplex para no tener que abrir el sitio de cada cadena. Cada horario lleva directo a la página de compra del cine. El éxito es encontrar película, cine y horario en pocos toques y llegar a la compra.

## Positioning
Todas las cadenas de la zona en una sola cartelera, filtrable por día, zona, cadena, idioma y formato, con link directo a la compra.

## Operating Context
Un scraper en GitHub Actions actualiza los datos cada pocos minutos y publica el sitio estático en GitHub Pages. Si una cadena o un cine falla, se muestran los últimos datos conocidos marcados como sin actualizar.

## Capabilities and Constraints
- Sitio estático (`public/`), sin cuentas ni backend.
- Datos de las cinco cadenas mencionadas; los afiches se sirven desde el propio sitio.
- Texto en español rioplatense.
- Restricciones de marca y de interfaz: sin decidir (no confirmadas en init).

## Brand Commitments
Nombre Erizo e iso propio (hombre con flor roja bebiendo de un coco). En el repo se usan monogramas propios para las cadenas, no sus logos oficiales.

## Evidence on Hand
Datos reales en `public/data.json`. No hay testimonios, métricas de uso ni investigación de usuarios; no inventarlos.

## Product Principles
- Llegar de la intención ("quiero ver algo") a la compra en la menor cantidad de pasos.
- Una sola lista honesta: si un dato está desactualizado, decirlo.
- Pensado primero para el celular.
