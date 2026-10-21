-- A nickname for each destination ("Work", "Gym"), shown in place of its address. It's kept on every route to that
-- destination and the app renames them together. The existing "own routes" policy covers it: people can only read
-- and change their own routes. Run after 0003.
alter table public.routes add column dest_nickname text
  check (dest_nickname is null or (char_length(dest_nickname) between 1 and 40 and dest_nickname = btrim(dest_nickname)));
