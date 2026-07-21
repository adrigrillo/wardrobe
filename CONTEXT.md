# Armario

Este contexto describe las prendas disponibles, cómo se agrupan y dónde se encuentran, tanto en sus ubicaciones habituales como durante un viaje.

## Lenguaje

**Modelo de prenda**:
Conjunto de unidades físicamente intercambiables que comparten tipo de prenda, color/estilo y marca. Esa combinación constituye su identidad y no puede repetirse; expresiones semánticamente parecidas siguen siendo distintas.
_Evitar_: Nombre, ficha, item, elemento

**Tipo de prenda**:
Clase base de la prenda, como camiseta, pantalón, sudadera o zapatillas. Los calificadores como corto, térmico, de algodón o de montaña no forman parte del tipo.
_Evitar_: Categoría, subtipo

**Color/estilo**:
Descripción libre y principal que distingue un modelo, incluyendo color, estampado, longitud, material, corte o cualquier rasgo reconocible.
_Evitar_: Descripción, nombre

**Marca**:
Fabricante o marca comercial del modelo; `Sin marca` representa que no existe o no se conoce.
_Evitar_: Fabricante desconocido, Nisu

**Unidad**:
Una prenda física, un par o un conjunto que se cuenta como una sola pieza del inventario.
_Evitar_: Fila

**Reparto**:
Cantidad de unidades de un mismo modelo que comparten ubicación base, uso y estado.
_Evitar_: Lote, fila

**Reclasificar**:
Separar una o más unidades hacia otro modelo cuando cambia permanentemente alguno de sus rasgos de identidad, conservando su ubicación base, uso y estado.
_Evitar_: Editar el modelo

**Ubicación**:
Lugar físico gestionado por el armario. No puede desactivarse mientras siga siendo la ubicación base de alguna unidad.

**Ubicación base**:
Lugar al que pertenecen las unidades cuando no están asignadas a un viaje.
_Evitar_: Ubicación actual

**Uso**:
Actividad principal para la que se reserva un reparto, como salir, gimnasio, montaña, campo, casa o guarreo.
_Evitar_: Estado

**Estado**:
Condición funcional de un reparto: buen estado, rota o retirada.
_Evitar_: Uso, ubicación

**Viaje**:
Asignación temporal de una cantidad a un destino libre y, opcionalmente, a un equipaje, sin cambiar su ubicación base. Solo puede existir un viaje a la vez y no tiene estados intermedios: existe hasta que se finaliza.
_Evitar_: Traslado

**En viaje**:
Situación temporal de las unidades desde que se añaden al viaje hasta que este finaliza; mientras dura, no están disponibles en su ubicación base. Los cambios realizados durante el viaje se conservan al regresar.

**Retirada**:
Unidad inutilizable que deja de estar disponible, aunque permanece registrada como parte de la historia del armario.
_Evitar_: Eliminada, rota

**Eliminar**:
Borrar definitivamente un modelo creado por error que no forma parte del historial de ningún viaje.
_Evitar_: Retirar
