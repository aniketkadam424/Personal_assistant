import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
export function database(connectionString = process.env.DATABASE_URL) {
  if (!connectionString)
    throw new Error("Configure DATABASE_URL before starting the API.");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}
