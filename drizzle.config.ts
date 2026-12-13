export default {
  schema: './packages/db/src/pg/schema.ts',
  out: './packages/db/src/pg/migrations',
  dialect: 'postgresql',
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      'postgres://foliover_app:change_me_in_prod@localhost:5432/foliover_core',
  },
};
