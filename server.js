const express = require("express");
const cors = require("cors");
const path = require("node:path");
if (!process.env.MONGODB_URI) {
    process.loadEnvFile(path.join(__dirname, ".env"));
}
const { randomUUID, timingSafeEqual } = require("node:crypto");
const { MongoClient, ObjectId } = require("mongodb");

const orderIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function parseLessonId(value) {
    const id = Number(value);
    if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(id)) {
        throw httpError(400, "Invalid lesson ID.");
    }
    return id;
}

function parseOrderId(value) {
    if (orderIdPattern.test(value)) return value;
    if (/^[a-f0-9]{24}$/i.test(value)) return new ObjectId(value);
    throw httpError(400, "Invalid order ID.");
}

function matchesUpdateKey(value) {
    const expected = Buffer.from(process.env.LESSON_UPDATE_KEY || "");
    const provided = Buffer.from(value || "");
    return expected.length > 0 && expected.length === provided.length
        && timingSafeEqual(expected, provided);
}
const namePattern = /^\p{L}+$/u;
const phonePattern = /^[0-9]+$/;

function httpError(status, message) {
    return Object.assign(new Error(message), { status });
}

function createApp(db, client) {
    const app = express();
    const lessons = db.collection("lesson");
    const orders = db.collection("order");

    app.disable("x-powered-by");
    app.use((req, res, next) => {
        const started = Date.now();
        const requestPath = req.path;
        res.on("finish", () => {
            console.log(`${new Date().toISOString()} ${req.method} ${requestPath} ${res.statusCode} ${Date.now() - started}ms`);
        });
        next();
    });
    app.use(cors());
    app.use(express.json({ limit: "32kb" }));

    app.use("/images", express.static(path.join(__dirname, "images")));
    app.use("/images", (req, res) => {
        const match = /^\/([\w-]+)\.jpe?g$/i.exec(req.path);
        // Existing lesson records use JPG names. The starter images are PNG files.
        if (!match) return res.status(404).json({ message: "Lesson image not found." });
        res.sendFile(match[1] + ".png", { root: path.join(__dirname, "images") }, error => {
            if (error && !res.headersSent) {
                res.status(404).json({ message: "Lesson image not found." });
            }
        });
    });

    app.get("/lessons", async (req, res) => {
        const q = String(req.query.q ?? "").trim().toLowerCase();
        const teacherId = String(req.query.teacher ?? "");
        const teacher = teacherId
            ? await db.collection("teacher").findOne({ _id: teacherId })
            : null;
        const filter = teacherId ? { id: { $in: teacher?.lessonIDs ?? [] } } : {};
        const matches = (await lessons.find(filter).toArray()).filter(lesson =>
            [lesson.topic, lesson.location, lesson.price, lesson.space].some(value =>
                String(value).toLowerCase().includes(q)
            )
        );
        res.json(matches);
    });

    app.get("/teachers", async (_req, res) => {
        res.json(await db.collection("teacher").find({}).sort({ lastName: 1 }).toArray());
    });

    app.post("/orders", async (req, res) => {
        const { orderId = randomUUID(), name, phone, items } = req.body ?? {};
        if (typeof orderId !== "string" || !orderIdPattern.test(orderId)
            || typeof name !== "string" || !namePattern.test(name) || name.length > 80
            || typeof phone !== "string" || !phonePattern.test(phone) || phone.length > 25
            || !Array.isArray(items) || items.length === 0 || items.length > 100) {
            throw httpError(400, "Enter valid order details.");
        }

        const seen = new Set();
        const lines = items.map(item => {
            const { lessonId, quantity } = item ?? {};
            if (!Number.isSafeInteger(lessonId) || lessonId < 1
                || seen.has(lessonId) || !Number.isSafeInteger(quantity) || quantity < 1) {
                throw httpError(400, "Each lesson must appear once with a positive quantity.");
            }
            seen.add(lessonId);
            return { lessonId, quantity };
        });
        const expected = { name, phone, items: lines };
        let result;
        try {
            result = await orders.updateOne(
                { _id: orderId }, { $setOnInsert: { ...expected, status: "pending", createdAt: new Date() } },
                { upsert: true }
            );
        } catch (error) {
            if (error.code !== 11000) throw error;
        }

        const saved = await orders.findOne({ _id: orderId });
        if (saved.name !== name || saved.phone !== phone
            || JSON.stringify(saved.items) !== JSON.stringify(lines)) {
            throw httpError(409, "This order ID is already in use.");
        }
        res.status(result?.upsertedCount ? 201 : 200).json({ orderId, status: saved.status });
    });

    app.put("/lessons/:lessonId", async (req, res) => {
        const lessonId = parseLessonId(req.params.lessonId);

        if (typeof req.body?.orderId === "string") {
            const { orderId } = req.body;
            const orderKey = parseOrderId(orderId);
            await client.withSession(session => session.withTransaction(async () => {
                const order = await orders.findOne({ _id: orderKey }, { session });
                if (!order || !order.items.some(item => item.lessonId === lessonId)) {
                    throw httpError(404, "Order does not contain this lesson.");
                }
                if (order.status === "complete") return;

                for (const item of order.items) {
                    const lesson = await lessons.findOne({ id: item.lessonId }, { session });
                    if (!lesson || lesson.space < item.quantity) {
                        throw httpError(409, "A lesson no longer has enough spaces.");
                    }
                    await lessons.updateOne(
                        { id: item.lessonId },
                        { $set: { space: lesson.space - item.quantity } },
                        { session }
                    );
                }
                await orders.updateOne(
                    { _id: orderKey },
                    { $set: { status: "complete", completedAt: new Date() } },
                    { session }
                );
            }));
            return res.json({ orderId, status: "complete" });
        }

        // The marking demo can set any editable lesson field directly.
        if (!matchesUpdateKey(req.get("X-Lesson-Update-Key"))) {
            throw httpError(403, "An update key is required for direct lesson edits.");
        }

        const updates = req.body ?? {};
        const fields = Object.keys(updates);
        const validators = {
            topic: value => typeof value === "string" && Boolean(value.trim()),
            location: value => typeof value === "string" && Boolean(value.trim()),
            price: value => Number.isFinite(value) && value >= 0,
            space: value => Number.isSafeInteger(value) && value >= 0,
            image: value => typeof value === "string" && /^[\w-]+\.(png|jpe?g|webp)$/i.test(value)
        };
        if (fields.length === 0 || fields.some(field =>
            !Object.hasOwn(validators, field) || !validators[field](updates[field])
        )) {
            throw httpError(400, "Supply at least one valid editable lesson field.");
        }
        const updated = await lessons.findOneAndUpdate(
            { id: lessonId }, { $set: updates }, { returnDocument: "after" }
        );
        if (!updated) throw httpError(404, "Lesson not found.");
        res.json(updated);
    });

    app.get("/enrolment/:lessonid", async (req, res) => {
        const lessonId = parseLessonId(req.params.lessonid);
        if (!await lessons.findOne({ id: lessonId })) throw httpError(404, "Lesson not found.");

        const [result] = await orders.aggregate([
            { $match: { status: "complete", "items.lessonId": lessonId } },
            { $unwind: "$items" },
            { $match: { "items.lessonId": lessonId } },
            { $group: { _id: null, enrolment: { $sum: "$items.quantity" } } }
        ]).toArray();
        res.json({ lessonId, enrolment: result?.enrolment ?? 0 });
    });

    app.use((_req, res) => res.status(404).json({ message: "Route not found." }));
    app.use((error, _req, res, next) => {
        if (res.headersSent) return next(error);
        const status = error.status ?? 500;
        if (status >= 500) console.error(error);
        res.status(status).json({ message: status >= 500 ? "Server error." : error.message });
    });

    return app;
}

async function start() {
    if (!process.env.MONGODB_URI) throw new Error("Set MONGODB_URI.");
    const client = new MongoClient(process.env.MONGODB_URI);
    await client.connect();
    await client.db("admin").command({ ping: 1 });
    const db = client.db(process.env.MONGODB_DB || "after_school");
    const port = process.env.PORT || 3000;
    createApp(db, client).listen(port, () => {
        console.log("Connected to MongoDB Atlas");
        console.log(`Server running on port ${port}`);
    });
}

if (require.main === module) {
    start().catch(error => {
        console.error(error.message);
        process.exit(1);
    });
}

module.exports = { createApp };
