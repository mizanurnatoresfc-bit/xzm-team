@extends('xzm-layout')
@section('content')
@include('xzm-header')
<div class="panel"><h1>{{ $u->name }}</h1><p>{{ config('xzm.roles')[$u->role] }}</p><small>{{ now('Asia/Dhaka')->format('d-m-Y') }} | বাংলাদেশ সময়</small></div>
<a class="action" href="{{ route('attendance') }}">
    <strong>আজকের হাজিরা</strong>
    <span>{{ in_array($u->role, ['staff','rider']) ? 'জমা ও অবস্থা' : ($u->role === 'manager' ? 'তালিকা ও যাচাই' : 'তালিকা দেখুন') }} →</span>
</a>
<h2>পরিকল্পিত বিভাগ</h2>
<div class="grid">
@foreach($modules as $key => $module)
    <div class="tile">{{ $key === 'attendance' ? 'ছুটি' : $module[0] }}</div>
@endforeach
</div>
<footer>XZM TEAM · পরীক্ষামূলক সংস্করণ</footer>
@endsection
