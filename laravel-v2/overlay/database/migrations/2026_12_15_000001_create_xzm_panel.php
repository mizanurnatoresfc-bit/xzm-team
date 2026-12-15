<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('xzm_admins', function (Blueprint $t) {
            $t->id();
            $t->string('employee_id', 30)->unique();
            $t->string('mobile', 11)->unique();
            $t->string('email')->unique();
            $t->string('password')->nullable();
            $t->boolean('active')->default(true);
            $t->unsignedInteger('revision')->default(1);
            $t->string('reset_hash', 64)->nullable()->unique();
            $t->timestamp('reset_until')->nullable();
            $t->timestamps();
        });
        Schema::create('xzm_companies', function (Blueprint $t) {
            $t->id();
            $t->string('name', 90)->unique();
            $t->timestamps();
        });
        Schema::create('xzm_zones', function (Blueprint $t) {
            $t->id(); $t->foreignId('company_id')->constrained('xzm_companies');
            $t->string('name', 90);
            $t->unique(['company_id','name']);
            $t->unique(['company_id','id']);
        });
        Schema::create('xzm_hubs', function (Blueprint $t) {
            $t->id(); $t->unsignedBigInteger('company_id'); $t->unsignedBigInteger('zone_id');
            $t->string('name', 90);
            $t->foreign(['company_id','zone_id'])->references(['company_id','id'])->on('xzm_zones');
            $t->unique(['zone_id','name']); $t->unique(['company_id','id']);
        });
        Schema::create('xzm_people', function (Blueprint $t) {
            $t->id(); $t->unsignedBigInteger('company_id'); $t->unsignedBigInteger('hub_id');
            $t->foreign(['company_id','hub_id'])->references(['company_id','id'])->on('xzm_hubs');
            $t->string('name', 90); $t->string('employee_id',30); $t->string('role',20);
            $t->string('status',16)->default('pending');
            $t->string('reason')->nullable();
            $t->timestamps();
            $t->unique(['company_id','employee_id']); $t->index(['company_id','status']);
        });
        Schema::create('xzm_permissions', function (Blueprint $t) {
            $t->id(); $t->foreignId('company_id')->constrained('xzm_companies');
            $t->string('role',20); $t->string('permission',40);
            $t->unique(['company_id','role','permission']);
        });
        Schema::create('xzm_activity', function (Blueprint $t) {
            $t->id(); $t->foreignId('company_id')->constrained('xzm_companies');
            $t->foreignId('admin_id')->constrained('xzm_admins');
            $t->string('event',32); $t->string('target',120); $t->timestamp('created_at');
            $t->index(['company_id','id']);
        });
    }
};
