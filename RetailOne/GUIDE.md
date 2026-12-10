# RetailOne: Simple Guide

## 1. What RetailOne is

RetailOne helps shoppers ask a store about its products, prices, stock, and published policies. Store owners add the information, and shoppers ask by typing or speaking. RetailOne does not take orders or payments.

## 2. What you need before starting

1. Install Node.js version 22 or newer. It lets this app run on your computer.
2. Install Chrome or another current browser that can use a microphone.
3. Get access to a MongoDB Atlas account. This online service keeps the store and account records.
4. Get an OpenRouter account with a working key and credit. This service helps answer questions and turn speech into text.
5. Open the .env file beside README.md in the main RetailOne folder. This is the private settings file.
6. Put your own details under these names in that file: OPENROUTER_API_KEY, MONGODB_URI, MONGODB_USERNAME, and MONGODB_PASSWORD. If someone has already filled it in, leave it alone.
7. Set a spending limit for your OpenRouter key on the OpenRouter website.

## 3. How to start it

Terminal is the window where you paste the commands below. This copy of the project is in your Downloads/RetailOne-main folder. Keep both Terminal windows open while you use RetailOne.

1. Open a Terminal window.
2. Move to the server folder. The server keeps records and answers questions.

~~~bash
cd ~/Downloads/RetailOne-main/server
~~~

3. Download the parts the server needs.

~~~bash
npm install
~~~

4. Start the server.

~~~bash
npm run dev
~~~

5. Open a second Terminal window.
6. Move to the website folder.

~~~bash
cd ~/Downloads/RetailOne-main/app
~~~

7. Download the parts the website needs.

~~~bash
npm install
~~~

8. Start the website.

~~~bash
npm run dev
~~~

9. Open http://localhost:3000 in your browser. This is the website address. Keep both Terminal windows running.

## 4. How to stop it

1. Press Ctrl+C in the server Terminal window.
2. Press Ctrl+C in the website Terminal window.

## 5. For store owners

1. Click **Get started** on the website.
2. Enter your email address.
3. Enter a password with at least 10 characters.
4. Choose **Manage a store** under **I want to**.
5. Click **Create account**.
6. Enter a name for your store on the manager page.
7. Click **Create store**.
8. In **Import products**, choose superstore_products.csv from the main project folder. A CSV is a spreadsheet-like file; this one has 106 sample products.
9. Click **Upload CSV**.
10. Wait for the import message. Product search may take a little longer to get ready.
11. Write your own store policy in a plain text .txt or .md file. Keep it under 32 KB.
12. Enter its name in **Document title**.
13. Choose the file under **Policy or FAQ file**.
14. Click **Upload draft**. A draft is private.
15. Click **Preview** to read what you uploaded.
16. Click **Publish** so shoppers can get answers from it.

## 6. For shoppers

1. Create an account with **Shop and ask questions**, or sign in to your shopper account.
2. Open **Stores**.
3. Click the store you want to ask.
4. Choose English, Urdu, or Roman Urdu in **Voice language**. This choice also sets the language for typed answers. Roman Urdu means Urdu written with English letters.
5. Type a question in **Ask a question**.
6. Click the send arrow beside the question.
7. For a spoken question, click **Record**.
8. Allow microphone access if your browser asks.
9. Say your question.
10. Click **Stop**. Recording also stops by itself after 30 seconds.
11. Check the text in **Transcript — edit before sending**.
12. Fix any wrong words there.
13. Click **Send corrected transcript**.
14. Read the **Sources** cards under the answer. A card shows the product or published policy used for that answer, with its last update time. If nothing was found, there may be no card.

## 7. If something goes wrong

1. If the microphone is blocked, allow microphone access in your browser settings. You can still type questions.
2. If an answer does not arrive, check that the server Terminal is still running.
3. If the app says the answer service failed, check your OpenRouter account for credit and key access.
4. If the answer says “I don't know,” ask the owner to add or publish the missing store information.
5. If the site does not open, check that the website Terminal is still running.
6. If it still does not open, use http://localhost:3000 instead of the server address.

## 8. Good to know

Answers can take several seconds, and sometimes longer. Urdu speech may produce text that needs small fixes before you send it. Roman Urdu speech may appear in Urdu letters; change it to English letters if you want Roman Urdu. Prices and stock show the last information saved by the owner, so check availability before you visit.
