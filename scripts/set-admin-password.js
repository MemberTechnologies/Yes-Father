#!/usr/bin/env node
/**
 * Administrator password helper.
 *
 * Usage (from the application root):
 *   node scripts/set-admin-password.js --list
 *   node scripts/set-admin-password.js you@example.com 'NewPassword123'
 *   node scripts/set-admin-password.js you@example.com 'NewPassword123' --create --name "Super Administrator"
 *
 * The script connects with the same DB_* values as the app (.env in the project
 * root), so it works both locally and on the cPanel host.
 */
'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const bcrypt = require('bcryptjs');
const mysql2 = require('mysql2');
const { Sequelize, DataTypes } = require('sequelize');

const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USER,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT, 10) || 3306,
    dialect: 'mysql',
    dialectModule: mysql2,
    logging: false,
    define: { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci', underscored: true, timestamps: true },
  }
);

const Administrator = sequelize.define(
  'Administrator',
  {
    id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
    uuid: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, unique: true, allowNull: false },
    fullName: { type: DataTypes.STRING(160), allowNull: false },
    email: { type: DataTypes.STRING(190), allowNull: false, unique: true },
    passwordHash: { type: DataTypes.STRING(255), allowNull: false },
    isSuperAdmin: { type: DataTypes.BOOLEAN, defaultValue: false },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
    lastLoginAt: { type: DataTypes.DATE, allowNull: true },
    loginAttempts: { type: DataTypes.INTEGER.UNSIGNED, defaultValue: 0 },
    lockedUntil: { type: DataTypes.DATE, allowNull: true },
    avatarPath: { type: DataTypes.STRING(500), allowNull: true },
  },
  { tableName: 'administrators' }
);

function usage() {
  console.log('Usage:');
  console.log('  node scripts/set-admin-password.js --list');
  console.log('  node scripts/set-admin-password.js <email> <password> [--create] [--name "Full Name"]');
}

(async () => {
  const args = process.argv.slice(2);

  try {
    await sequelize.authenticate();

    if (args.includes('--list')) {
      const admins = await Administrator.findAll({
        attributes: ['id', 'email', 'fullName', 'isSuperAdmin', 'isActive', 'lastLoginAt', 'lockedUntil'],
        order: [['id', 'ASC']],
      });
      if (!admins.length) {
        console.log('No administrators found. Create one with:');
        console.log('  node scripts/set-admin-password.js you@example.com \'Password123\' --create');
      } else {
        console.log(`${admins.length} administrator(s):`);
        for (const a of admins) {
          console.log(`  #${a.id}  ${a.email}  name="${a.fullName}"  superAdmin=${a.isSuperAdmin}  active=${a.isActive}` +
            `${a.lockedUntil ? `  lockedUntil=${a.lockedUntil.toISOString()}` : ''}` +
            `${a.lastLoginAt ? `  lastLogin=${a.lastLoginAt.toISOString()}` : '  lastLogin=never'}`);
        }
      }
      await sequelize.close();
      process.exit(0);
    }

    const email = (args[0] || '').trim().toLowerCase();
    const password = args[1] || '';
    const create = args.includes('--create');
    const nameIndex = args.indexOf('--name');
    const fullName = nameIndex >= 0 ? args[nameIndex + 1] : 'Super Administrator';

    if (!email || !password) { usage(); await sequelize.close(); process.exit(1); }
    if (password.length < 8 || password.length > 128) {
      console.error('Password must be between 8 and 128 characters.');
      await sequelize.close(); process.exit(1);
    }

    const passwordHash = await bcrypt.hash(password, 12);
    let admin = await Administrator.findOne({ where: { email } });

    if (admin) {
      admin.passwordHash = passwordHash;
      admin.loginAttempts = 0;
      admin.lockedUntil = null;
      admin.isActive = true;
      admin.isSuperAdmin = true;
      if (fullName) admin.fullName = fullName;
      await admin.save();
      console.log(`Password updated for administrator #${admin.id} (${admin.email}).`);
    } else if (create) {
      admin = await Administrator.create({ fullName, email, passwordHash, isSuperAdmin: true, isActive: true });
      console.log(`Administrator created: #${admin.id} (${admin.email}).`);
    } else {
      console.error(`No administrator with the email "${email}".`);
      console.error('Add --create to create it, or run with --list to see the existing accounts.');
      await sequelize.close();
      process.exit(2);
    }

    console.log('Sign in at /admin/login with that email and the password you just set.');
    await sequelize.close();
    process.exit(0);
  } catch (err) {
    console.error('Failed:', err.message);
    try { await sequelize.close(); } catch (_) { /* ignore */ }
    process.exit(1);
  }
})();
