'use strict';
require('dotenv').config();
const {Pool}=require('pg');
const {markNoShows}=require('../src/appointments/no-show');

const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});

async function run(){
  if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
  const result=await markNoShows(pool);
  if(result.rowCount)console.log('Automatically marked no-show appointments:',result.rows);
  else console.log('No appointments eligible for automatic no-show marking.');
}

run().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>pool.end());
