-- Local development only. Runs once, when the Docker volume is empty (see docker-compose.yml).
--
-- Two databases on one local server, each owned by its own login role. Neither role can
-- connect to the other database (plan 4.2: separate credentials per store). The migration
-- runner also refuses to apply one store's migrations to the other store's database.

create role ltw_identity login password 'ltw_identity_local';
create role ltw_vault    login password 'ltw_vault_local';

create database ltw_identity owner ltw_identity;
create database ltw_vault    owner ltw_vault;

-- By default every role may connect to every database. Only the owner may connect here.
revoke all on database ltw_identity from public;
revoke all on database ltw_vault    from public;
