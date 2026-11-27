# Wardrobe

PWA privada y local para gestionar un armario en español. Permite buscar prendas, repartir cantidades entre ubicaciones, cambiar su uso o estado y preparar un único viaje activo sin alterar la ubicación base.

La aplicación no tiene servidor de datos, cuentas ni analítica. El inventario vive en IndexedDB dentro del navegador; GitHub Pages publica únicamente los archivos de `app/`.

## Primer uso

1. Abre la aplicación publicada e instálala desde el navegador si quieres usarla como una app.
2. En **Ajustes**, configura al menos una ubicación y un uso, o usa **Importar JSON** con una copia existente y confirma la sustitución.
3. Revisa en Ajustes las incidencias de revisión que haya pendientes.
4. Exporta una copia JSON a Nextcloud antes de cambiar de dispositivo.

El dispositivo que estés usando es la única copia autoritativa. La importación sustituye el inventario completo: no mezcla cambios de dos dispositivos.

## Modelo del inventario

Un modelo queda identificado por `tipo de prenda + color/estilo + marca`. El color o estilo es texto libre y el dato visual principal. Si se añade otra unidad con una identidad ya existente, su cantidad se suma; no se crean duplicados.

Las unidades se agrupan en repartos con una ubicación base, un uso y un estado. Los movimientos, cambios de uso, cambios de estado y reclasificaciones pueden afectar a una parte de la cantidad. Una prenda rota sigue siendo usable; una retirada queda archivada.

Durante un viaje las unidades dejan de estar disponibles en su ubicación base, pero siguen perteneciendo a ella. Los cambios de estado o identidad realizados durante el viaje se conservan al finalizarlo.

El vocabulario completo está en [CONTEXT.md](CONTEXT.md).

## Desarrollo local

No hay dependencias que instalar ni proceso de compilación:

```bash
python -m http.server 8000 --directory app
```

Después abre `http://localhost:8000`.

Ejecuta las pruebas con:

```bash
node --test tests/*.test.mjs
```

Cada `push` a `main` (y cada pull request, sin desplegar) ejecuta las pruebas, comprueba que no haya inventarios dentro de `app/` y despliega la PWA con GitHub Pages.
