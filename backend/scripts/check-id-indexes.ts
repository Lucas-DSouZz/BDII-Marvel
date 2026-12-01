
import "dotenv/config";
import { MongoClient } from "mongodb";

async function main() {
    const uri = process.env.MONGODB_URI;
    const database = process.env.MONGODB_DB;

    if (!uri || !database) {
        throw new Error("MongoDB environment variables not defined.");
    }

    if (database !== "MarvelDB_v2") {
        throw new Error("Unexpected database.");
    }

    const client = new MongoClient(uri);

    try {
        await client.connect();

        const db = client.db(database);

        const collections = await db.listCollections().toArray();

        const results = [];

        for (const collection of collections) {
            if (collection.name === "counters") continue;
            if (collection.type !== "collection") continue;

            const indexes = await db
                .collection(collection.name)
                .indexes();

            const uniqueId = indexes.some(index =>
                index.unique === true &&
                Object.keys(index.key).length === 1 &&
                index.key.id === 1 &&
                !index.sparse &&
                !index.partialFilterExpression
            );

            results.push({
                colecao: collection.name,
                idUnico: uniqueId ? "SIM" : "NAO",
                status: uniqueId ? "OK" : "PENDENTE"
            });
        }

        console.table(results);

        const missing = results.filter(
            item => item.status === "PENDENTE"
        );

        console.log("Colecoes verificadas:", results.length);
        console.log("Colecoes sem indice unico de ID:", missing.length);

    } finally {
        await client.close();
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
