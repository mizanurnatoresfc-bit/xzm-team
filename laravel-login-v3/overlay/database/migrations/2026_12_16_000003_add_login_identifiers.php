<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->string('company_id', 40)->nullable()->unique();
            $table->string('mobile', 11)->nullable()->unique();
        });
    }

    public function down(): void
    {
        Schema::table('users', function (Blueprint $table) {
            $table->dropUnique(['company_id']);
            $table->dropUnique(['mobile']);
            $table->dropColumn(['company_id', 'mobile']);
        });
    }
};
