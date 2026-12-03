# The Extra Hour Backend

The Express API serves after-school lessons and lesson images. It uses MongoDB Atlas to store lessons, teachers, and bookings.

## Run locally

1. Open a terminal in the `backend` folder.
2. Run `npm ci` to install the dependencies.
3. Create a `.env` file in this folder using `.env.example` as a template. Set `MONGODB_URI` to your Atlas connection string. Keep the real `.env` file private.
4. If you are setting up a fresh database, run `node --env-file=.env seed.js` to add the sample lessons and teachers.
5. Run `node server.js` to start the API.
6. Open `http://localhost:3000/lessons` to check that the server returns the lesson list.

## Postman booking demo

1. Send `GET http://localhost:3000/lessons`. Find Maths (`id: 1`) and note its current `space`. It needs at least one available space for this demo.
2. Send `POST http://localhost:3000/orders`. Set **Body → raw → JSON** and use:

   ```json
   {
     "name": "Demo",
     "phone": "07123456789",
     "items": [{ "lessonId": 1, "quantity": 1 }]
   }
   ```

   Expect `201 Created` and `status: "pending"`. Copy the returned `orderId`.

3. Send `PUT http://localhost:3000/lessons/1` with this JSON body:

   ```json
   {
     "orderId": "PASTE_THE_NEW_ORDER_ID_HERE"
   }
   ```

   Expect `200 OK` and `status: "complete"`.

4. Send `GET http://localhost:3000/lessons` again. Maths should have one fewer available space.
5. Send `GET http://localhost:3000/enrolment/1` to see the total number of Maths spaces booked across completed orders.

Completing the same order ID twice will not deduct another space.