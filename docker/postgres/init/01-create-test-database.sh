#!/bin/bash
# Creates the integration-test database alongside the application one.
# Runs only on first initialisation of an empty data volume.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
	CREATE DATABASE "${POSTGRES_TEST_DB}";
EOSQL

echo "created test database: ${POSTGRES_TEST_DB}"
