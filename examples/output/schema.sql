CREATE TABLE authors (
   id INTEGER PRIMARY KEY,
   name TEXT NOT NULL,
   created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE books (
   id INTEGER PRIMARY KEY,
   title TEXT NOT NULL,
   author_id INTEGER NOT NULL REFERENCES authors (id),
   created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX books_author_id_index ON books (author_id);

