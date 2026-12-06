---
title: Knowledge, search and chat
---

## Knowledge documents

![Empty Knowledge page](img/knowledge-empty.jpg)

Project **documents** are texts every employee of the project can use (style guides, policies, price lists).

![A new document](img/knowledge-new.jpg)

Paste text, or load a `.txt`, `.md` or **PDF** file. At most 50 documents, 20,000 characters each and 200,000 together.

![The list](img/knowledge-list.jpg)

![Adding a web page](img/knowledge-web-page.jpg)

**Add a web page**: the server reads a public page once (http/https, at most 2 MB, 10 seconds, 3 redirects) and returns its title and text to the form.

![The page's text](img/knowledge-web-page-result.jpg)

Nothing is saved until you press **Save**, and the page is not refreshed later. Private, local and metadata addresses are refused. Pages built by scripts give no text.

![A PDF](img/knowledge-pdf.jpg)

PDF text is taken out **in your browser** (the file is never uploaded; max 10 MB and 100 pages) and shown to check. Scans without text, protected and broken files give a message.

## Search box

![Search results](img/knowledge-search.jpg)

Type words to find the best passage of each matching document, best first, with your words marked. It uses words only (BM25, word endings cut, titles count).

## How runs and chat use documents

A run or chat reply receives at most 12,000 characters. If all documents fit, all are given. Otherwise the passages (about 900 characters) that best match the task, its comments or the message are chosen, marked `excerpt`. If the embedding service is available, passages are also ranked **by meaning** and merged with the word ranking, so a question can find a fact that shares no word with it. The run screen says "by words" or "by words and by meaning". Without the service the run continues with words only.

## Chat

![A chat](img/chat.jpg)

Open **Chat with** an employee for a **private** conversation. The reply uses the job description, memory, documents and the last 20 messages. It has **no tools** and cannot create tasks. Each reply counts in the daily limit and the budget. There is no streaming, voice, or group chat yet.

![Create a task from a message](img/chat-create-task.jpg)

Any message has a **Create task** button: a form opens, and the usual task API creates it. Nothing starts by itself.
