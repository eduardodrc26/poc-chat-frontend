# Frontend - PoC Concilianet (Salas de Audiencias)

Este proyecto es la interfaz de usuario construida en Angular para la Prueba de Concepto (PoC) del sistema de audiencias virtuales. Integra chat en tiempo real mediante WebSockets (STOMP) y videollamadas controladas a través de la API externa de Jitsi Meet.

## Requisitos Previos

Asegúrate de tener instalados en tu entorno de desarrollo:

- **Node.js** (v18 o superior recomendado)
- **Angular CLI** (`npm install -g @angular/cli`)

---

## Instalación y Ejecución Local

1. **Instalar dependencias:**
   Clona el repositorio y ejecuta el siguiente comando en la raíz del proyecto para descargar los paquetes necesarios:

```bash
  npm install
```

2. Levantar el servidor de desarrollo:
   Ejecuta la aplicación de Angular:

```Bash
  ng serve
```

La aplicación estará disponible en http://localhost:4200.

## Prueba de Arquitectura Distribuida (Redis Pub/Sub)

Para comprobar que Redis está sincronizando correctamente los mensajes de chat entre múltiples instancias del backend, debes simular un entorno distribuido levantando tu API de Spring Boot dos veces en puertos distintos.

## Paso 1: Levantar las instancias del Backend

Asegúrate de tener tu contenedor de Redis corriendo. Luego, abre dos terminales distintas en la raíz de tu proyecto backend y ejecuta:

Terminal 1 (Instancia A):

```Bash
# Sobrescribimos la variable del puerto temporalmente para esta ejecución
SERVER_PORT=8083 ./mvnw spring-boot:run
```

Terminal 2 (Instancia B):

```Bash
SERVER_PORT=8082 ./mvnw spring-boot:run
```

(Nota: Si usas tu IDE para ejecutar el proyecto, simplemente duplica tu configuración de ejecución y modifícale la variable de entorno SERVER_PORT a la segunda).

### Paso 2: Configurar los clientes en el Frontend

1. Abre dos pestañas en tu navegador apuntando a http://localhost:4200.

2. Pestaña 1 (Conciliador):

   - Selecciona el backend Spring Boot - Puerto 8083.

   - Ingresa tu nombre.

   - Marca la casilla "Soy el Conciliador / Administrador".

   - Haz clic en "Unirse a la Audiencia".

3. Pestaña 2 (Consumidor/Proveedor):

   - Selecciona el backend Spring Boot - Puerto 8082.

   - Ingresa un nombre distinto.

   - Deja la casilla desmarcada.

   - Haz clic en "Unirse a la Audiencia".

### Paso 3: Validar la comunicación

Escribe un mensaje desde cualquiera de las dos pestañas. El flujo que ocurrirá es:

1. El usuario de la Pestaña 1 envía el mensaje al backend en el puerto 8083.

2. El backend 8083 guarda en la base de datos y publica el mensaje en Redis.

3. El backend 8082 escucha a Redis, recibe el mensaje y lo empuja vía WebSocket a la Pestaña 2.

Si el mensaje aparece instantáneamente en ambas pantallas, tu arquitectura pub/sub con Redis funciona a la perfección.

## Tecnologías Utilizadas

- Angular (Standalone Components, Signals)

- @stomp/stompjs (Cliente STOMP para WebSockets)

- Jitsi Meet External API (Gestión e incrustación de videollamadas seguras)
