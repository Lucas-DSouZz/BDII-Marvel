
import "dotenv/config";
import { MongoClient } from "mongodb";

async function testConnection() {
    const uri = process.env.MONGODB_URI;

    if (!uri) {
        console.error("MONGODB_URI não definida no .env");
        process.exitCode = 1;
        return;
    }

    const client = new MongoClient(uri);

    try {
        await client.connect();

        await client.db("admin").command({ ping: 1 });

        console.log("Conexão com MongoDB realizada com sucesso!");

        const databases = await client
            .db("admin")
            .admin()
            .listDatabases();

        console.log("\nBancos de dados encontrados:");

        for (const database of databases.databases) {
            console.log(`- ${database.name}`);
        }

    } catch (error) {
        console.error("Erro ao conectar:", error);
        process.exitCode = 1;
    } finally {
        await client.close();
    }
}

testConnection();
