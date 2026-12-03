# The Extra Hour Backend

The Express API serves after-school lessons and lesson images. It uses MongoDB Atlas to store lessons, teachers, and bookings.

## Run locally

1. Open a terminal in the `backend` folder.
2. Run `npm ci` to install the dependencies.
3. Create a `.env` file in this folder using `.env.example` as a template. Set `MONGODB_URI` to your Atlas connection string. Keep the real `.env` file private.
4. If you are setting up a fresh database, run `node --env-file=.env seed.js` to add the sample lessons and teachers.
5. Run `node server.js` to start the API.
6. Open `http://localhost:3000/lessons` to check that the server returns the lesson list.