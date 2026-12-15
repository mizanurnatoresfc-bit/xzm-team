<?php

use Illuminate\Support\Facades\{DB,Artisan};

Artisan::command('xzm:owner',function(){
    if(DB::table('xzm_admins')->exists()) return 1;
    $id=strtoupper(trim($this->ask('Employee ID')));
    $mobile=trim($this->ask('Bangladesh mobile'));
    $email=strtolower(trim($this->ask('Account email')));
    if(!preg_match('/^[A-Z0-9_-]{1,30}$/D',$id)||preg_match('/^01[3-9][0-9]{8}$/D',$id)||
        !preg_match('/^01[3-9][0-9]{8}$/D',$mobile)||!filter_var($email,FILTER_VALIDATE_EMAIL))return 1;
    DB::transaction(function()use($id,$mobile,$email){
        DB::table('xzm_admins')->insert(['id'=>1,'employee_id'=>$id,'mobile'=>$mobile,'email'=>$email,'created_at'=>now(),'updated_at'=>now()]);
    });
    $this->info('Owner registered. Request a private reset link from /admin.');
    return 0;
});
