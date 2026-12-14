# Security deployment notes

Copy `.env.example` to `.env`, replace every `replace-with-*` value with a unique random secret, set `MONGO_URI` to your MongoDB Atlas SRV URI, and fill in the Firebase project ID and frontend Firebase settings. Use a dedicated Atlas database user with access only to the `quantumedge` database, and allow-list the deployment host's outbound IP in Atlas Network Access. Keep `.env` out of version control. Firebase Admin can verify ID tokens using the project ID; provide a service account when the deployment needs Admin SDK operations that require Google credentials. Rotate the Atlas password because the previous credential was shared in chat, and rotate old RabbitMQ, TURN, and JWT values anywhere they were previously deployed.

The API connects directly to MongoDB Atlas over its TLS-protected SRV connection. No MongoDB server, root database account, initialization script, or database volume is part of the Compose stack. The seed command updates the curriculum record without deleting existing users or courses.

Workers no longer receive the host Docker socket. They run each submitted program as UID 65534 with a sanitized environment and Linux resource limits. Worker containers are read-only except for temporary storage, have dropped capabilities except those needed to switch to the unprivileged UID, and use an internal broker-only network with no direct internet route. This reduces host and credential exposure; it still shares the worker container's kernel and is not equivalent to a separate VM or a dedicated syscall-filtered sandbox service.

The frontend image serves the production Vite build through Nginx. Frontend Firebase values are build arguments and are public client configuration, not server secrets.
