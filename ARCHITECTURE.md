# ðŸ› ï¸ QuantumEdge Architecture

QuantumEdge is a distributed application designed to provide interactive quantum computing curriculum. It uses a modern, scalable microservices architecture that safely executes user-provided quantum code.

## Environment Configuration

The project uses one repository-root `.env` file for backend services and the Vite frontend. Frontend build-time settings use the `VITE_` prefix (including all Firebase web configuration keys); `frontend/vite.config.ts` points Vite to the root directory. Update `.env` before running `npm run build` in `frontend`, because Vite embeds these values into the generated static bundle. The committed `.env.example` documents the required keys without storing credentials.
## System Diagram

```mermaid
graph TD
    %% Define styles
    classDef client fill:#3b82f6,stroke:#1d4ed8,stroke-width:2px,color:#fff
    classDef api fill:#10b981,stroke:#047857,stroke-width:2px,color:#fff
    classDef queue fill:#f59e0b,stroke:#b45309,stroke-width:2px,color:#fff
    classDef db fill:#8b5cf6,stroke:#6d28d9,stroke-width:2px,color:#fff
    classDef worker fill:#ef4444,stroke:#b91c1c,stroke-width:2px,color:#fff

    %% Components
    subgraph ClientBrowsers["Client Browsers (React/Vite)"]
        ClientA[User A]:::client
        ClientB[User B]:::client
        ClientC[User C]:::client
        
        ClientA -. "WebRTC Video/Audio" .- ClientB
        ClientB -. "WebRTC Video/Audio" .- ClientC
        ClientC -. "WebRTC Video/Audio" .- ClientA
    end
    Nginx((Nginx<br/>Load Balancer<br/>HTTPS / WSS)):::client
    API[API Gateway<br/>3x Replicas<br/>Express.js + Socket.io]:::api
    Redis[(Redis<br/>Rate Limiting &<br/>Socket.io Adapter)]:::db
    Mongo[(MongoDB Atlas<br/>Users, Projects, Jobs)]:::db
    RabbitMQ[[RabbitMQ<br/>Message Broker]]:::queue
    TURN((Coturn<br/>TURN Server)):::client
    Firebase((Firebase<br/>Auth API)):::client
    Gemini((Gemini AI<br/>API)):::client
    Yjs[Yjs CRDT Server<br/>WebSocket]:::api
    
    subgraph Workers
        PyWorker[Python Worker<br/>Qiskit]:::worker
        CppWorker[C++ Worker<br/>QuEST]:::worker
    end

    subgraph Sandboxes
        PySandbox[Python Sandbox<br/>Docker]:::worker
        CppSandbox[C++ Sandbox<br/>Docker]:::worker
    end

    %% Flow
    ClientA -- "OAuth2" --> Firebase
    ClientBrowsers -- "HTTPS / WSS\n(Rate Limited)" --> Nginx
    ClientBrowsers -. "STUN/TURN Relay" .-> TURN
    Nginx -- "Reverse Proxy\nRound Robin" --> API
    Nginx -- "/yjs/ Proxy" --> Yjs
    ClientBrowsers -- "WSS Sync" --> Yjs
    API <--> Redis
    API <--> Mongo
    API -- "REST / WebSocket Stream" --> Gemini
    
    API -- "Publish Job\n(Async)" --> RabbitMQ
    RabbitMQ -- "Consume Job" --> PyWorker
    RabbitMQ -- "Consume Job" --> CppWorker
    
    PyWorker -- "Spawn/Exec" --> PySandbox
    CppWorker -- "Spawn/Exec" --> CppSandbox
    
    PyWorker -- "Publish Result" --> RabbitMQ
    CppWorker -- "Publish Result" --> RabbitMQ
    
    RabbitMQ -- "Consume Result" --> API
```

## Component Details

### 1. Nginx (Reverse Proxy & Load Balancer)
- **Role:** Handles incoming HTTPS and WSS (Secure WebSockets) traffic. Terminates SSL/TLS via Let's Encrypt and acts as a **Round-Robin Load Balancer**, distributing traffic evenly across 3 API Gateway replicas using Docker's internal DNS resolver.
- **Security:** Protects against direct exposure of internal services, blocks malformed requests, and provides a layer of DDOS protection.

### 2. Frontend (React / Vite)
- **Role:** Interactive UI with Monaco editor (multi-file project support), markdown rendering, and circuit visualizations.
- **WebRTC:** Uses simple-peer to establish a Full Mesh topology (direct peer-to-peer UDP connections) for low-latency video and audio streaming during multiplayer meetings. 
- **TURN Server:** In cases where users are behind strict corporate firewalls or symmetric NATs, traffic seamlessly falls back to our self-hosted **Coturn** relay server (port 3478).
- **Auth:** Integrates with Firebase SDK for secure authentication.

### 3. API Gateway (Node.js / Express + Socket.io)
- **Role:** Scaled to **3 replicas**, it acts as the central entry point for all API requests. Handles routing, rate limiting, and queueing jobs.
- **Pre-Flight Validation:** Executes lightning-fast Python `ast.parse` syntax checks before queuing, rejecting malformed code in `<50ms` and saving massive compute resources.
- **WebSockets:** Uses `socket.io` to manage real-time rooms for Group Chat, Whiteboards, and the **Streaming AI Pair Programmer** (typing directly into the user's Monaco Editor via Gemini).
- **Redis Adapter:** Uses `@socket.io/redis-adapter` to perfectly synchronize WebSocket events across all 3 backend replicas.
- **Rate Limiting:** Sliding-window rate limiter backed by Redis.

### 4. Redis (Cache, Rate Limiting, & Pub/Sub)
- **Role:** High-speed in-memory store.
- **Usage:** Used for tracking rate limit counters per IP, and serving as the Pub/Sub messaging backplane for the Socket.io Redis Adapter to scale WebSocket rooms horizontally.

### 5. MongoDB Atlas (Managed Database)
- **Role:** Managed persistent storage for user profiles, curriculum content, projects, discussions, and simulation job records.
- **Connection:** The API connects using `MONGO_URI` from the ignored root `.env`. Use an Atlas SRV URI scoped to the `quantumedge` database and a database user with only the permissions the app needs. The URI and database traffic stay on the server side; the browser never receives database credentials.
- **Network access:** Allow the deployment host's outbound IP in Atlas Network Access. Atlas protects the SRV connection with TLS; do not expose the URI in source code, logs, or client configuration.

### 6. RabbitMQ (Message Broker)
- **Role:** Asynchronous task queue decoupling the API Gateway from execution workers.
- **Why not gRPC?** Code execution takes 5â€“15 seconds. gRPC (synchronous request/response) would block the API thread and keep HTTP connections open too long. The asynchronous fire-and-forget publish/subscribe pattern of RabbitMQ is perfect for this.

### 7. Simulation Workers (Python & C++)
- **Role:** Listen to RabbitMQ for jobs, execute them safely, and post results back to RabbitMQ.
- **Security:** Workers run job subprocesses as an unprivileged UID with a sanitized environment, resource limits, read-only worker filesystems, and broker-only internal networking. Jobs share the worker container kernel, so this provides containment but not a VM-grade sandbox.

## ðŸ“Š System Resource Requirements

To run this application reliably, the following minimum system resources are required:

### Storage (Disk Size)
Disk use is primarily from application and worker images; Atlas stores database data outside the host:
- **Source Code:** ~10 MB
- **Base Infrastructure Images:** RabbitMQ (~250MB), Redis (~35MB)
- **Custom Built Images:** C++ Worker (1.42GB), Python Worker (1.34GB), Frontend (767MB), API Gateway (265MB)

### Memory (RAM)
The application requires **about 1 GB to 2.5 GB of RAM**, depending on builds and concurrent simulations. Atlas database memory is managed outside the host.

**Local service memory (approximate):**
- Frontend (Nginx): ~20 MB
- RabbitMQ: ~140 MB
- API Gateway: ~45 MB
- Workers & Redis: ~35 MB combined

**Spike Memory:**
- **Building:** Running `docker compose up --build` uses over 1.5GB RAM due to C++ compilation (CMake) and Python package downloads.
- **Execution:** When a user runs a simulation, the workers spawn temporary Docker containers that can consume up to 256MB of RAM per concurrent job.

*(Note: When running on a 1GB RAM machine like an AWS `t2.micro`, a 2GB Swap file is mandatory to prevent Out-Of-Memory crashes during the build and execution phases).*

