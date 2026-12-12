import { Pool } from "pg";

export function createPostgresPool(databaseUrl: string | undefined) {
  if (!databaseUrl) {
    throw new Error(
      "Missing DATABASE_URL: configure a PostgreSQL connection string to run PicImpact.",
    );
  }
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 10_000 });
  const logClientError = (error: NodeJS.ErrnoException) => {
    console.error("A checked-out PostgreSQL connection failed.", error.code);
  };
  pool.on("acquire", (client) => client.on("error", logClientError));
  pool.on("release", (_error, client) => client.removeListener("error", logClientError));
  pool.on("error", (error: NodeJS.ErrnoException) => console.error("An idle PostgreSQL connection failed.", error.code));
  return pool;
}
