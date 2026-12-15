<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('attendance_requests', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users');
            $table->foreignId('hub_id')->constrained('hubs');
            $table->date('work_date');
            $table->unsignedInteger('attempt');
            $table->string('status')->default('pending');
            $table->string('reason', 300)->nullable();
            $table->foreignId('reviewer_id')->nullable()->constrained('users');
            $table->timestamps();
            $table->unique(['user_id', 'work_date', 'attempt']);
            $table->index(['work_date', 'hub_id', 'status']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('attendance_requests');
    }
};
