import fp from 'fastify-plugin';
import cors from '@fastify/cors';
import type { FastifyInstance } from 'fastify';

/**
 * Reads the origins, besides that of the web app, whose pages may call the API.
 *
 * @param app - The server, whose configuration names them.
 * @returns The origins, empty when none are configured.
 */
export function corsOriginsOf(app: FastifyInstance): string[] {
  return app.config.api.corsOrigins?.split(',').map((origin) => origin.trim()) ?? [];
}

async function corsPlugin(app: FastifyInstance): Promise<void> {
  const origins = corsOriginsOf(app);

  await app.register(cors, {
    origin: origins.length > 0 ? origins : false,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    // A text save names the version it was made against, and the content routes answer the version of
    // the text they serve or saved, which a page on another origin reads only when it is exposed.
    allowedHeaders: ['Content-Type', 'Authorization', 'If-Text-Version'],
    exposedHeaders: ['Text-Version'],
  });
}

export const corsPluginWrapped = fp(corsPlugin, {
  name: 'cors-plugin',
});
