#!/bin/bash
(
set -eu
mongosh --quiet --norc <<'JS'
db.getSiblingDB('orbital_wallet').createUser({
  user: process.env.ORBITAL_MONGO_USER,
  pwd: process.env.ORBITAL_MONGO_PASSWORD,
  roles: [{ role: 'readWrite', db: 'orbital_wallet' }]
})
JS
)
