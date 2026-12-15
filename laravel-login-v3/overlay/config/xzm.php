<?php
return [
    'roles'=>[
        'super_admin'=>'Super Admin', 'zonal_manager'=>'Zonal Manager', 'manager'=>'Hub Manager', 'staff'=>'Staff', 'rider'=>'Rider',
    ],
    'modules'=>[
        'employee'=>['কর্মী ও নতুন আইডি',['super_admin','zonal_manager','manager']],
        'attendance'=>['হাজিরা ও ছুটি',['super_admin','zonal_manager','manager','staff','rider']],
        'registers'=>['হাবের খাতা',['super_admin','zonal_manager','manager']],
        'accounts'=>['হিসাব ও খরচ',['super_admin','zonal_manager','manager']],
        'data_entry'=>['ডাটা এন্ট্রি',['super_admin','zonal_manager','manager','staff']],
        'rider'=>['রুট ও রাইডার',['super_admin','zonal_manager','manager','rider']],
        'transport'=>['পরিবহন',['super_admin','zonal_manager','manager']],
        'operations'=>['আমার কাজ',['super_admin','zonal_manager','manager','staff','rider']],
        'reports'=>['রিপোর্ট',['super_admin','zonal_manager','manager']],
        'system'=>['সিস্টেম নিয়ন্ত্রণ',['super_admin']],
    ],
];
