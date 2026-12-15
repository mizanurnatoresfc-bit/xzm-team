<?php
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;
return new class extends Migration {
    public function up(): void {
        Schema::create('zones', function (Blueprint $t) { $t->id(); $t->string('name'); $t->timestamps(); });
        Schema::create('hubs', function (Blueprint $t) { $t->id(); $t->foreignId('zone_id')->constrained()->restrictOnDelete(); $t->string('name'); $t->timestamps(); });
        Schema::table('users', function (Blueprint $t) {
            $t->string('role')->default('unassigned');
            $t->foreignId('zone_id')->nullable()->constrained()->restrictOnDelete();
            $t->foreignId('hub_id')->nullable()->constrained()->restrictOnDelete();
            $t->boolean('is_active')->default(false);
        });
    }
    public function down(): void {
        Schema::table('users', function (Blueprint $t) { $t->dropConstrainedForeignId('hub_id'); $t->dropConstrainedForeignId('zone_id'); $t->dropColumn(['role','is_active']); });
        Schema::dropIfExists('hubs'); Schema::dropIfExists('zones');
    }
};
