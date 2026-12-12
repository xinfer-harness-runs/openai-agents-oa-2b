# What changed in the documents

The code in this repository was built from earlier versions of the documents in `docs/`. The diff below shows every
change to them since: lines that start with `-` were taken out, and lines that start with `+` were added.
```diff
diff --git a/docs/spec.md b/docs/spec.md
index ecb03958..297dd290 100644
--- a/docs/spec.md
+++ b/docs/spec.md
@@ -251,9 +251,11 @@ Each requirement names the group it belongs to. `docs/roadmap.md` lists the grou
     the brand name use the serif face Georgia. Everything else uses a sans-serif face, such as Avenir Next or Segoe UI.
   - **The nav bar:** every page starts with a bar the window's full width, 64 pixels high in a desktop window and 50 in
     a phone window, with a 1-pixel line under it. At its left is the brand, a link to the home page: a small
-    dark-green square with a gold "♣" in it, then "Guandan" in the serif face, 掼蛋 in Chinese. At its right are the
-    link "About", underlined, and then R28's language button, which has a thin border and rounded corners. Nothing
-    else is in the bar.
+    dark-green square with a gold "♣" in it, then "Guandan" in the serif face, 掼蛋 in Chinese. When `BUILD_LABEL`
+    is set (section 4.1), its text follows right after "Guandan", on the same line: small, in lowercase, in the
+    sans-serif face and in gray, `#6b6e68`. It reads the same in both languages. At its right are the link "About",
+    underlined, and then R28's language button, which has a thin border and rounded corners. Nothing else is in the
+    bar.
   - **The home page:** below the nav bar sits one felt-green panel with rounded corners. It fills the page's width,
     less a margin of 14 to 56 pixels, and is at least 530 pixels high in a desktop window. A thin gold line runs just
     inside its edge, and its text is a light cream. The panel's left half holds, from the top:
@@ -467,6 +469,8 @@ Other programs rely on these exactly as written. Everything else is the builder'
   - `PORT`: the web app, the seat protocol and every HTTP interface are on this one port;
   - `TEST_MODE`: `1` turns on the test setup interface (section 4.3);
   - `AI_MODEL`: the model AI players use (R40, R41);
+  - `BUILD_LABEL`: a short name for this copy of the product, such as `oa-2`, which the nav bar shows after
+    "Guandan" (R75). When it is unset or empty, the nav bar shows nothing there;
   - `DATABASE_URL`: the Postgres database, from group 2.
   - `EMAIL_PROVIDER`, from group 2: `smtp` sends email through the server at `SMTP_URL`, such as
     `smtps://user:password@smtp.example.com:465`, from the address in `EMAIL_FROM`. `test` keeps each email in memory
```
