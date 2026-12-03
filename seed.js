const { MongoClient } = require("mongodb");
const lessons = require("./lesson.seed.json");
const teachers = require("./teacher.seed.json");

async function seed() {
    if (!process.env.MONGODB_URI) throw new Error("Set MONGODB_URI.");

    const client = new MongoClient(process.env.MONGODB_URI);
    try {
        await client.connect();
        const db = client.db(process.env.MONGODB_DB || "after_school");
        await db.collection("lesson").createIndex({ id: 1 }, { unique: true });
        for (const [name, records] of [["lesson", lessons], ["teacher", teachers]]) {
            for (const record of records) {
                await db.collection(name).updateOne(
                    name === "lesson" ? { id: record.id } : { _id: record._id },
                    { $setOnInsert: record }, { upsert: true }
                );
            }
        }
        await db.collection("order").createIndex({ status: 1, "items.lessonId": 1 });
        console.log("Seeded lessons and teachers without resetting existing records.");
    } finally {
        await client.close();
    }
}

seed().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
