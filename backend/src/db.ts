
import "dotenv/config";
import { MongoClient, type Db } from "mongodb";

const mongoUri = process.env.MONGODB_URI;
const mongoDatabase = process.env.MONGODB_DB;

if (!mongoUri) {
    throw new Error("MONGODB_URI not defined.");
}

if (!mongoDatabase) {
    throw new Error("MONGODB_DB not defined.");
}

export const mongoClient = new MongoClient(mongoUri);

export const db: Db = mongoClient.db(mongoDatabase);

export async function connectMongoDB(): Promise<void> {
    await mongoClient.connect();

    await db.command({ ping: 1 });

    console.log(
        `MongoDB conectado: ${db.databaseName}`
    );
}
